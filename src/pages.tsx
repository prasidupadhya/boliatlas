/** Static pages rendered at build time. They ship no JavaScript, apart from the keyboards page's device filter. */
import type { ComponentChildren, JSX } from "preact";
import type { Credits } from "../scripts/compile-credits.js";
import { formatDay, latestCheck, REPO_URL } from "./site.js";
import type { ModelScope, VoiceModelEntry } from "./types.js";

const NAV = [
  ["/", "Atlas"],
  ["/keyboards", "Keyboards"],
  ["/credits", "Sources"],
  [REPO_URL, "GitHub"],
] as const;

/** A link to another site. It opens in a new tab, so this page stays open. */
export function Out(props: JSX.IntrinsicElements["a"]): JSX.Element {
  return <a target="_blank" rel="noopener" {...props} />;
}

export function Page(props: { children: ComponentChildren; foot?: ComponentChildren; current?: string }): JSX.Element {
  return (
    <div class="atlas page">
      <a href="#main" class="skip-link">
        Skip to content
      </a>
      <header class="topbar">
        <div class="topbar-inner shell">
          <a class="wordmark" href="/">
            <span class="notranslate">BoliAtlas</span>
            <span class="wordmark-sub">
              <span aria-hidden="true">— </span>Nepal&apos;s Voice Atlas
            </span>
          </a>
          <nav class="toplinks" aria-label="Site">
            {NAV.map(([href, label]) =>
              href === REPO_URL ? (
                <Out key={href} href={href}>
                  {label}
                </Out>
              ) : (
                <a key={href} href={href} aria-current={href === props.current ? "page" : undefined}>
                  {label}
                </a>
              ),
            )}
          </nav>
        </div>
      </header>
      <main id="main" class="shell" tabIndex={-1}>
        {props.children}
      </main>
      <footer class="shell">
        <p class="colophon">
          <span>
            <span class="notranslate">boliatlas</span> · Open data, open source{props.foot}
          </span>
          <a href="/">Back to the atlas</a>
        </p>
      </footer>
    </div>
  );
}

function Section(props: { id: string; title: string; note: string; children: ComponentChildren }): JSX.Element {
  return (
    <section id={props.id} class="credit-section" aria-labelledby={`${props.id}-title`}>
      <div class="credit-intro">
        <h2 id={`${props.id}-title`}>{props.title}</h2>
        <p>{props.note}</p>
      </div>
      <div class="credit-body">{props.children}</div>
    </section>
  );
}

/** An arrow back to the top that needs no script. */
export function ScrollTop(): JSX.Element {
  return (
    <a class="scroll-top" href="#top" aria-label="Scroll back to top">
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
      </svg>
    </a>
  );
}

/** One credited work: linked name, who made it, and what it is used for. */
function Work(props: { name: string; by: string; url: string; note: string; license?: string }): JSX.Element {
  return (
    <li class="work">
      <Out class="work-name" href={props.url}>
        {props.name}
      </Out>
      <span class="work-by">
        {props.by}
        {props.license !== undefined && (
          <>
            {" "}
            · <span class="nowrap">{props.license}</span>
          </>
        )}
      </span>
      <span class="work-note">{props.note}</span>
    </li>
  );
}

function Labs(props: { scope: ModelScope; models: readonly VoiceModelEntry[]; credits: Credits }): JSX.Element {
  const labs = new Map<string, VoiceModelEntry[]>();
  for (const m of props.models) {
    if (m.scope === props.scope) labs.set(m.lab, [...(labs.get(m.lab) ?? []), m]);
  }
  return (
    <>
      {[...labs].map(([lab, models]) => {
        const extra = props.credits.labs[lab];
        return (
          <article key={lab} class="lab">
            <h3>
              <Out href={extra?.url ?? models[0]!.labUrl}>{lab}</Out>
            </h3>
            {extra?.people !== undefined && (
              <p class="lab-people">
                {extra.people}.{extra.paper !== undefined && <Out href={extra.paper}>Read the paper</Out>}
              </p>
            )}
            <ul class="lab-models">
              {models.map((m) => (
                <li key={m.id}>
                  <i class={`dot dot-${m.modality}`} aria-hidden="true" />
                  <span class="lab-model">
                    <Out href={m.modelUrl}>{m.name}</Out>
                    {m.demoUrl !== undefined && (
                      <Out class="lab-demo" href={m.demoUrl} aria-label={`Demo of ${m.name}`}>
                        Demo
                      </Out>
                    )}
                  </span>
                  <span class="lab-kind">{m.modality.toUpperCase()}</span>
                  <span class="lab-license">{m.modelLicense}</span>
                </li>
              ))}
            </ul>
          </article>
        );
      })}
    </>
  );
}

export function CreditsPage(props: { models: readonly VoiceModelEntry[]; credits: Credits }): JSX.Element {
  const { credits } = props;
  const models = props.models.filter((m) => m.status === "verified");
  const nameOf = new Map(models.map((m) => [m.id, m.name]));
  const usedBy = (ids: readonly string[]): string => `Used by ${ids.map((id) => nameOf.get(id) ?? id).join(", ")}`;
  const labCount = new Set(models.map((m) => m.lab)).size;
  const updated = latestCheck(models);
  return (
    <Page
      current="/credits"
      foot={
        <>
          {" "}
          · Last updated <time dateTime={updated}>{formatDay(updated)}</time>
        </>
      }
    >
      <div class="credit-hero">
        <h1>Sources &amp; credits</h1>
        <p>
          BoliAtlas only draws the map. The {models.length} speech models on it come from {labCount} labs and
          independent authors, built on the census, recordings and tools of many more. Each work links to its original
          page.
        </p>
        <nav class="credit-nav" aria-label="On this page">
          <a href="#data">Census, map &amp; mountains</a>
          <a href="#nepali-labs">Nepali labs</a>
          <a href="#global-open">Global open</a>
          <a href="#base-models">Base models</a>
          <a href="#speech-data">Speech data</a>
          <a href="#tools">Type &amp; tools</a>
        </nav>
      </div>

      <Section id="data" title="Census, map & mountains" note="Where the languages, shares, district borders and closing scene come from.">
        <ul class="works">
          {credits.data.map((w) => (
            <Work key={w.name} name={w.name} by={w.by} url={w.url} license={w.license} note={w.use} />
          ))}
        </ul>
      </Section>

      <Section
        id="nepali-labs"
        title="Nepali labs"
        note="Teams, students and independent researchers building speech models for Nepal."
      >
        <Labs scope="nepal_lab" models={models} credits={credits} />
      </Section>

      <Section
        id="global-open"
        title="Global open"
        note="International teams and community authors whose open models cover Nepal's languages."
      >
        <Labs scope="global_open" models={models} credits={credits} />
      </Section>

      <Section
        id="base-models"
        title="Base models"
        note="Open work the listed models were built on, as stated by their authors on each model page."
      >
        <ul class="works">
          {credits.models.map((w) => (
            <Work key={w.name} name={w.name} by={w.by} url={w.url} note={usedBy(w.usedBy)} />
          ))}
        </ul>
      </Section>

      <Section
        id="speech-data"
        title="Speech data"
        note="Recordings behind the models. Thousands of speakers and volunteers gave their voices to these."
      >
        <ul class="works">
          {credits.datasets.map((w) => (
            <Work key={w.name} name={w.name} by={w.by} url={w.url} note={usedBy(w.usedBy)} />
          ))}
        </ul>
      </Section>

      <Section id="tools" title="Type & tools" note="The typefaces and open-source software this site is made with.">
        <ul class="works">
          {credits.tools.map((w) => (
            <Work key={w.name} name={w.name} by={w.by} url={w.url} license={w.license} note={w.use} />
          ))}
        </ul>
      </Section>

      <ScrollTop />
      <div class="credit-end">
        <h2>Is a credit missing or wrong?</h2>
        <p>
          Tell us and it will be fixed. The Nepali clip on the home page is <em>Voice by Sakhiya</em>, by Nikit Hamal.
        </p>
        <Out class="pill pill-ink" href={`${REPO_URL}/issues/new`}>
          Report a credit
        </Out>
      </div>
    </Page>
  );
}

export function NotFoundPage(): JSX.Element {
  return (
    <Page>
      <div class="credit-hero not-found">
        <h1>This page is silent</h1>
        <p>There is no page at this address. All 77 districts are on the atlas.</p>
        <a class="pill pill-ink" href="/">
          Open the atlas
        </a>
      </div>
    </Page>
  );
}
