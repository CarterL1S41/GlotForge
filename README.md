<p align="center">
  <img src="https://raw.githubusercontent.com/CarterL1S41/GlotForge/main/docs/assets/social-preview.png" alt="GlotForge. Write your app in one language. Ship it in every language. A forge lit amber among evergreens, on a teal lake.">
</p>

# GlotForge

[![npm](https://img.shields.io/npm/v/glotforge)](https://www.npmjs.com/package/glotforge)
[![CI](https://github.com/CarterL1S41/GlotForge/actions/workflows/ci.yml/badge.svg)](https://github.com/CarterL1S41/GlotForge/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/glotforge)](https://github.com/CarterL1S41/GlotForge/blob/main/LICENSE)

**Write your app in one language. Ship it in every language.**

You write ordinary text in your components. GlotForge finds it, translates
it into every language you list, can speak it aloud with every word timed,
and keeps all of it in your repo. No keys to name. No translation files to
maintain. No localization platform. No translators to chase.

```tsx
<Trans>
  Contact <a href="/support">our team</a> before <b>Friday</b>
</Trans>
```

```
npx glotforge translate    # every language
npx glotforge voice        # every language, out loud
```

![One sentence in the code becoming ten translations](https://raw.githubusercontent.com/CarterL1S41/GlotForge/main/docs/assets/every-language.svg)

Most i18n libraries give you a place to put translations and stop there.
GlotForge is the whole job: the entire path from a sentence in your code to
a person hearing it in their own language.

![The greeting in five languages, each word lighting up as it is spoken](https://raw.githubusercontent.com/CarterL1S41/GlotForge/main/docs/assets/read-along.svg)

## What you get

- **Text stays text.** What you write in the component is the message.
  Change a sentence and only that sentence is redone.
- **Translation that knows your app.** It is told what your product is, what
  your terms mean, and which meaning you intended when a word has two. Every
  answer is checked before it is kept.
- **A voice in every language.** Mark a message and it is spoken, with each
  word timed so the page can read along.
- **Languages other tools give up on.** It runs a production app of 9,000
  strings in eight languages, Yoruba, Hausa and Amharic among them, with
  spoken audio.
- **It is all yours.** Translations and audio are plain files next to your
  code: reviewable in a pull request, restored by a revert, never paid for
  twice.
- **Guardrails.** Untranslated text fails lint, a pseudo-locale shows layout
  breaks before anything is translated, an inspector shows what every string
  is, and every run shows its cost before it spends.

![How GlotForge works: your code, then extract, translate and voice, then your app in every language](https://raw.githubusercontent.com/CarterL1S41/GlotForge/main/docs/assets/flow.svg)

## Getting started

```
npm install glotforge
npx glotforge init
```

Then follow
[Setup in a Next.js app](https://github.com/CarterL1S41/GlotForge/blob/main/docs/frameworks/nextjs.md).
It is four steps: the config, the loader, the provider and the lint rules.

![A translate run followed by a voice run, with the estimate shown before each](https://raw.githubusercontent.com/CarterL1S41/GlotForge/main/docs/assets/terminal.svg)

## Compatibility

GlotForge runs in production on Next.js 16 with React 19, built with
Turbopack and with webpack. That is the only setup I have tested. The
runtime is plain React and the build step is a standard webpack loader, so
other webpack setups should work. Vite is not supported yet. Node 22 or
later.

## Documentation

- [How it fits together](https://github.com/CarterL1S41/GlotForge/blob/main/docs/how-it-works.md):
  the pieces, and where translations live
- [Setup in a Next.js app](https://github.com/CarterL1S41/GlotForge/blob/main/docs/frameworks/nextjs.md)
- [Reference](https://github.com/CarterL1S41/GlotForge/blob/main/docs/reference.md):
  `<Trans>`, `<Plural>`, `t`, `msg`, the CLI, providers and models
- [Config options](https://github.com/CarterL1S41/GlotForge/blob/main/docs/config.md)
- [Spoken audio](https://github.com/CarterL1S41/GlotForge/blob/main/docs/voice.md)
- [A worked example](https://github.com/CarterL1S41/GlotForge/tree/main/examples/basic):
  eight strings, ten languages, 22 audio clips, and the exact prompt sent
- [Benchmarks](https://github.com/CarterL1S41/GlotForge/blob/main/benchmarks/README.md)
- [Development and releases](https://github.com/CarterL1S41/GlotForge/blob/main/docs/development.md)

Coming from another library? See how GlotForge compares with
[Lingui](https://github.com/CarterL1S41/GlotForge/blob/main/docs/comparisons/lingui.md)
and
[next-intl](https://github.com/CarterL1S41/GlotForge/blob/main/docs/comparisons/next-intl.md).

## License

[MIT](https://github.com/CarterL1S41/GlotForge/blob/main/LICENSE)
