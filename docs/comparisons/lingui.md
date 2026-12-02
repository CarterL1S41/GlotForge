# GlotForge and Lingui

Compared against Lingui 6.12.0 and its documentation at
[lingui.dev](https://lingui.dev), in December 2026. If Lingui has moved on
since, trust their docs over this page.

## The short version

GlotForge and Lingui start from the same idea: you write the text in your
code, and the tool works out the rest. I arrived at it on my own, and Lingui
got there years earlier.

From there they go different ways. GlotForge translates that text and speaks
it, itself, from one CLI, with your own API key. Lingui supports far more
frameworks and gives human translators the files and tools they already
use.

If you want every language filled in and voiced without setting up anything
else, that is what GlotForge is for. If you have translators, or you are not
on Next.js, Lingui is the better fit today.

## What GlotForge brings

### Translation is part of the tool

```
npx glotforge translate
```

That fills every missing string in every locale. There is no service to
sign up for and no file to send anywhere. I use it on a production app with
eight locales, and not having to arrange translation separately is the part
I would miss most.

- **Your own key, your choice of model.** Claude and OpenAI are built in,
  and any OpenAI-compatible provider works with a few lines of config, a
  local model included. Nothing sits between you and the model: no account,
  no hosted engine, no plan.
- **A different model per locale.** Run the common languages on a cheap
  model and give a hard one a stronger model with thinking on.
- **Your rules go with every request.** A description of the app and a
  glossary: terms to pin, names to leave alone, and standing rules like
  "always the formal form of address".
- **It checks the answers.** A translation that drops a placeholder or
  breaks a tag is rejected and asked for again.
- **It never pays twice.** Only strings missing from a catalog are sent.
  Change a sentence and that one sentence is translated again.

With Lingui, translation is something you arrange yourself. Its CLI
extracts, compiles and checks catalogs. To get them translated, its docs
point to Crowdin or Translation.io, or to editing the files by hand.

### You see the cost before you spend

Every run prints an estimate first and waits for a yes. `--dry-run` prints
it and stops.

The estimate is weighed for each target language, because the same text is
not the same number of tokens everywhere: about 1.5 times as many in Spanish
as in English on Claude's tokenizer, and about 2.7 times in Amharic. Those
weights are measured for 204 languages and several tokenizers (see
[benchmarks](../../benchmarks/README.md)), and your own catalogs correct
them as your project grows. I have checked the estimate against real runs.

### Spoken audio, with word timing

Mark a message `voice` and the same CLI generates audio for it in every
language, with the time each word starts and ends. The runtime plays it and
can highlight each word as it is read. Clips are committed with the
catalogs, or kept in a storage bucket when there are many.

Lingui has nothing like this, and I do not know of an i18n library that
does. See [Spoken audio](../voice.md).

### Less to run

- **No compile step.** Catalogs are plain JSON, hash to string, loaded as
  they are. Lingui compiles its catalogs into modules first, with a CLI
  command or a bundler plugin.
- **The committed catalog is the cache.** There is no separate state, and a
  git revert restores the code and its translations together.
- **One config file and one CLI** for extraction, translation, audio and
  status.

## What is the same

- Text lives in the source code. There are no keys to name.
- Message ids are a hash of the text, plus an optional context for words
  that mean two things.
- `<Trans>`, `<Plural>`, `t` and `msg`.
- A CLI that extracts messages from source.
- An ESLint plugin that catches text nobody marked for translation.
- A pseudo-locale for finding layout problems before real translations
  exist.

If you know one, the other will feel familiar.

## Where Lingui is ahead

- **Frameworks and bundlers.** React, React Native, Vue, SolidJS, Vite, Babel or SWC, and
  React Server Components. GlotForge has run in one app, on Next.js, and has
  no Vite plugin. See [Compatibility](../../README.md#compatibility).
- **Message format.** Lingui implements ICU MessageFormat, ordinals
  included. GlotForge has its own smaller grammar: placeholders, plural,
  select and tags.
- **Working with translators.** Lingui's catalogs are PO files by default,
  which translation tools open directly, and it integrates with translation
  management systems. GlotForge's catalogs are JSON meant for the CLI to
  fill. You can edit them by hand, and nothing more is built for people
  doing so.
- **Runtime size.** Lingui compiles messages ahead of time and ships no
  parser. GlotForge parses messages in the browser.
- **Age.** Lingui has years of production use and a community behind it.
  GlotForge is young, and I maintain it alone.

## Which to pick

Pick GlotForge if:

- You are on Next.js.
- You want translation done by a model, from your own key, without another
  service in the middle.
- You want to know what a run will cost before it starts.
- You want audio, or read-along highlighting.

Pick Lingui if:

- You are on Vite, React Native, Vue or Solid.
- People translate your app, and they need files their tools can open.
- You need all of ICU MessageFormat.
- You want the most established choice.
