# BoliAtlas

**BoliAtlas** is an interactive voice atlas and open speech coverage scoreboard for Nepal's 77 districts and languages, built on the Nepal Census 2021 mother-tongue dataset.

It tracks 49 verified open models across both Text to Speech (TTS) and Speech Recognition (STT): **78.2%** TTS (35 census languages, 14 models) and **77.9%** STT (33 census languages, 11 models) from Nepali labs including Ampixa 37, rising to **88.9%** TTS (42 languages) and **94.1%** STT (51 languages) with global open models, while highlighting the communities that remain silent. Switch the dual-color map between Both, TTS, and STT, inspect TTS and STT tabs on every language, listen to Sakhiya's Nepali sample, or open a shareable district route and build a pull-request entry for `data/models.json`.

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
