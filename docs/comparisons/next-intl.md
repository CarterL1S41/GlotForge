# GlotForge and next-intl

Compared against next-intl 4.16.2 and its documentation at
[next-intl.dev](https://next-intl.dev), in December 2026. If next-intl has
moved on since, trust their docs over this page.

## The short version

Both are built for Next.js, and they solve different halves of the problem.

next-intl is about running a multilingual app: routing by locale, rendering
messages on the server and the client, formatting dates and numbers. You
bring the translations.

GlotForge is about getting the translations, and the audio, made: you write
the text in your code, and one CLI translates it and speaks it with your own
API key. It does less at run time and does not route.

If your app needs locale routing and you already have a way to get strings
translated, next-intl is the better fit. If the translating is the part you
want handled, that is what GlotForge is for.

## What GlotForge brings

### Translation is part of the tool, and it is yours

```
npx glotforge translate
```

That fills every missing string in every locale. I use it on a production
app with eight locales, and not having to arrange translation separately is
the part I would miss most.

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

next-intl does not translate. Its docs point to a separate tool,
`@eloqnt/cli`, whose `translate` command fills in missing translations. That
tool's README shows the work going through a hosted engine that you log
into. That is a reasonable design, and it is the opposite choice: with
GlotForge the request goes from your machine to the provider you picked, on
your key, and you can read the prompt it sends.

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

next-intl has nothing like this, and I do not know of an i18n library that
does. See [Spoken audio](../voice.md).

### No keys, as the normal way to work

In GlotForge the text in your code is the message. There is no key to name
and no JSON file to keep in step by hand:

```tsx
<Trans>
  Contact <a href="/support">our team</a> before <b>Friday</b>
</Trans>
```

next-intl's main API is keyed: a `title` under an `About` namespace in a
JSON file, read with `useTranslations('About')`. It now also has
`useExtracted`, which takes inline text and generates the keys. Its docs
mark that API as experimental, and it is switched on under `experimental`
in the Next.js config.

Rich text shows the difference in style. In GlotForge the links and bold
text are ordinary JSX inside `<Trans>`. In next-intl a message carries named
tags, and `t.rich` maps each one to a function that renders it.

### The rest

- **An ESLint plugin** that flags text nobody marked for translation, so it
  cannot slip through review.
- **The committed catalog is the cache.** There is no separate state, and a
  git revert restores the code and its translations together.
- **One config file and one CLI** for extraction, translation, audio and
  status.

## What is the same

- Both target Next.js.
- Catalogs are JSON files, one per locale, committed with the code.
  next-intl can also use PO files.
- Plurals and select, and helpers for dates, numbers and currency built on
  the platform's `Intl`.
- Both can work from inline text, with the caveat above.

## Where next-intl is ahead

- **Routing.** Locale prefixes, domains, localized pathnames, and navigation
  helpers that respect them. GlotForge has none of that. It reads the locale
  from a cookie and leaves the URLs alone.
- **Server Components.** next-intl has an API for async server code,
  metadata, server actions and route handlers. GlotForge's components run on
  the client, with a small server helper for strings.
- **Message format.** next-intl uses ICU MessageFormat, ordinals included.
  GlotForge has its own smaller grammar: placeholders, plural, select and
  tags.
- **Reach and age.** It is widely used, supports both the App Router and the
  Pages Router, and has years of production use. GlotForge has run in one
  app, and I maintain it alone. See
  [Compatibility](../../README.md#compatibility).

## Which to pick

Pick GlotForge if:

- You want translation done by a model, from your own key, without another
  service in the middle.
- You want to know what a run will cost before it starts.
- You want audio, or read-along highlighting.
- You would rather write text than keys, without relying on an experimental
  API.

Pick next-intl if:

- Your app needs locale-based routing.
- You render most of your text in Server Components.
- You already have translations, or a team and a process that produce them.
- You need all of ICU MessageFormat.
- You want the most established choice for Next.js.
