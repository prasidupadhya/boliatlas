# BoliAtlas

**BoliAtlas** is an interactive voice atlas and open speech coverage scoreboard for Nepal's 77 districts and languages, built on the Nepal Census 2021 mother-tongue dataset.

It tracks 47 verified open models across both Text to Speech (TTS) and Speech Recognition (STT): **51.0%** TTS (8 languages, 13 models) and **47.8%** STT (3 languages, 10 models) from Nepali labs, rising to **85.0%** TTS (24 languages) and **84.2%** STT (27 languages) with global open models, while highlighting the communities that remain silent. Switch the dual-color map between Both, TTS, and STT, inspect TTS and STT tabs on every language, listen to Sakhiya's Nepali sample, or open a shareable district route and build a pull-request entry for `data/models.json`.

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

## Add a model

Add a verified TTS or STT entry to `data/models.json` and open a pull request. Run `npm run build && npm test` to validate.

## License

- Code: MIT (`LICENSE`)
- Data, map, fonts, and model credits: see `NOTICE`
