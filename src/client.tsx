import { hydrate } from "preact";
import { App } from "./App.js";
import atlasJson from "./generated/atlas.json";
import mapJson from "./generated/map.json";
import type { AtlasBundle, MapBundle } from "./types.js";

const atlas = atlasJson as unknown as AtlasBundle;
const map = mapJson as unknown as MapBundle;

const root = document.getElementById("app");
if (root !== null) {
  const slug = root.dataset["districtSlug"];
  hydrate(
    <App
      atlas={atlas}
      map={map}
      initialDistrictSlug={slug !== undefined && slug !== "" ? slug : null}
      siteUrl={root.dataset["siteUrl"] ?? window.location.origin}
    />,
    root,
  );
}
