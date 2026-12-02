# Basic example

What GlotForge produces from eight strings: ten languages of translation and
the greeting spoken in eleven. I wrote two files here, `src/app.tsx` and
`i18n.config.json`. The CLI wrote the rest.

This is output to read, not an app to run.

![One sentence in the code becoming ten translations](../../docs/assets/every-language.svg)

## What is here

| File                 | What it is                                                         |
| -------------------- | ------------------------------------------------------------------ |
| `src/app.tsx`        | The eight strings, one for each way of marking text                |
| `i18n.config.json`   | The settings: locales, the app description, a glossary, the voices |
| `i18n/messages.json` | What `extract` found, keyed by content hash                        |
| `i18n/catalog/`      | The translations, one file per language                            |
| `i18n/voice/`        | The audio catalogs: each clip, and when each word starts and ends  |
| `audio/`             | The clips, as MP3                                                  |
| `prompt.md`          | The exact request sent to the model for Spanish                    |

## How it was made

```
npx glotforge extract
npx glotforge translate
npx glotforge voice
```

The translations cost $0.10 on `claude-opus-5-5` and the 22 clips cost $0.02
on `gemini-3.8-flash-tts`, in December 2026. Each command printed its
estimate and waited before spending anything.

## Things to look at

- **The glossary at work.** The config says "book" means recording a
  transaction. "Book the payment" came back as "Registrar el pago" in
  Spanish and "Zahlung buchen" in German.
- **Context at work.** "Wire" is marked as a wire transfer, so Spanish has
  "Transferencia" and not a cable.
- **Plurals follow the language.** Besides "No items", the English message
  has two forms. `i18n/catalog/ar-SA.json` has the five Arabic needs, and
  `i18n/catalog/ja-JP.json` has one.
- **Tags move with the grammar.** In `i18n/catalog/ja-JP.json` the date
  comes before the team, and each keeps its tag.
- **Word timing.** `i18n/voice/es-ES.json` has the start and end of every
  word in milliseconds, which is what read-along highlighting runs on.
- **One voice, every language.** The same two voices speak all eleven. The
  speech model works out the language from the text.

## Two honest notes

- Nobody reviewed these translations. They are what the model returned.
- The Chinese and Arabic clips have a duration and no word timing. The
  alignment model did not accept those two locales, so GlotForge kept the
  audio and recorded the timing as sentence-level.
