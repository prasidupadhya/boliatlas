# BoliAtlas

**BoliAtlas** is an interactive voice atlas and open speech coverage scoreboard for Nepal's 77 districts and languages, built on the Nepal Census 2021 mother-tongue dataset.

It tracks 72 verified open models across both Text to Speech (TTS) and Speech Recognition (STT): **78.2%** TTS (35 census languages, 22 models) and **77.9%** STT (34 census languages, 19 models) from Nepali labs including Ampixa 37, rising to **91.7%** TTS (46 languages) and **95.8%** STT (52 languages) with global open models, while highlighting the communities that remain silent. Switch the dual-color map between Both, TTS, and STT, inspect TTS and STT tabs on every language, listen to Sakhiya's Nepali sample, or open a shareable district route and build a pull-request entry for `data/models.json`.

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

## Add a keyboard

[boliatlas.vercel.app/keyboards](https://boliatlas.vercel.app/keyboards) lists keyboards for Nepal's languages, and the fonts and converters that help write them. Add an entry to `keyboards` or `tools` in `data/keyboards.json`, with a 720 by 540 picture of its keys at `public/images/keyboards/<id>.webp` and a 96 by 96 icon at `<id>-icon.webp`.

## Sources and credits

Every lab, author, dataset, base model, typeface and tool is credited at [boliatlas.vercel.app/credits](https://boliatlas.vercel.app/credits). Labs and models come from `data/models.json`; everything else is in `data/credits.json`.

## License

- Code: MIT (`LICENSE`)
- Data, map, fonts, and model credits: see `NOTICE`
