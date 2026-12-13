# BoliAtlas

**BoliAtlas** is an interactive voice atlas and open speech coverage scoreboard for Nepal's 77 districts and languages, built on the Nepal Census 2021 mother-tongue dataset.

It maps which communities already have a verified AI voice: **50.7%** of Nepal across 6 mother tongues from Nepali labs (and **71.9%** across 14 mother tongues when including global open-source models), while highlighting the languages that are still silent. Every district has its own shareable route, language breakdown, and pull-request entry builder so anyone can add a verified voice model in `data/models.json`.

## Run locally

```bash
npm install
npm run build
npm run preview
```

Open `http://127.0.0.1:4173`.

## Checks

```bash
npm test
npm run test:e2e
npm run check:links
```

## Add a voice

Add a verified entry to `data/models.json` and open a pull request. Run `npm run build && npm test` to validate.

## License

- Code: MIT (`LICENSE`)
- Data, map, fonts, and voice credits: see `NOTICE`
