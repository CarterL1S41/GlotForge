# Config options

Every option of `i18n.config.json`, the file `glotforge init` creates at the
root of your app. Only `locales` is required. Everything else has a default.

```json
{
  "locales": ["es-ES", "fr-FR"],
  "sourceLocale": "en-US",
  "translation": { "model": "claude-opus-5-5" },
  "voice": { "voices": { "en-US": "en-US-Chirp3-HD-Aoede" } }
}
```

The pages that explain how these are used:
[Setup in a Next.js app](./frameworks/nextjs.md), the
[Reference](./reference.md) and [Spoken audio](./voice.md).

## Top level

| Option         | Default                                                                                                            | What it does                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `locales`      | required                                                                                                           | The locales to translate into. The source locale is left out of the list if you include it.       |
| `sourceLocale` | `"en-US"`                                                                                                          | The locale your source code is written in.                                                        |
| `include`      | `["src/**/*.{ts,tsx,js,jsx}"]`                                                                                     | Globs of the source files to scan for messages.                                                   |
| `exclude`      | `[]`                                                                                                               | Globs of source files to skip. `node_modules` and folders starting with a dot are always skipped. |
| `catalogDir`   | `"i18n"`                                                                                                           | The folder that holds `messages.json`, `catalog/` and `voice/`.                                   |
| `attributes`   | `placeholder`, `aria-label`, `aria-description`, `aria-roledescription`, `aria-valuetext`, `title`, `alt`, `label` | JSX attributes whose text is shown to people.                                                     |
| `translation`  | see below                                                                                                          | Settings for `glotforge translate`.                                                               |
| `voice`        | see below                                                                                                          | Settings for `glotforge voice`.                                                                   |

## `translation`

| Option        | Default             | What it does                                                                                                                          |
| ------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `model`       | `"claude-opus-5-5"` | The model that translates, as `"model"` or `"provider:model"`. A bare id means the `anthropic` provider.                              |
| `thinking`    | `true`              | Whether the model thinks before answering. Some models cannot turn it off.                                                            |
| `effort`      | not sent            | How hard the model thinks: `low`, `medium`, `high`, `xhigh` or `max`. Providers clamp it to what they support.                        |
| `overrides`   | `{}`                | `model`, `thinking` and `effort` for one locale, on top of the settings above. This is how each locale can run on its own model.      |
| `providers`   | `{}`                | Translation providers by name. `anthropic` and `openai` are built in. An entry with a built-in name changes that provider's settings. |
| `models`      | `{}`                | Prices for the cost estimate, and the tokenizer a model is weighed with, keyed by model reference.                                    |
| `batchSize`   | `20`                | Messages sent in one request.                                                                                                         |
| `appContext`  | `""`                | A short description of the app and its audience. It goes with every request.                                                          |
| `glossary`    | `{}`                | Rulings that must hold in every string, as label and guidance. It goes with every request, so every entry is paid for each time.      |
| `maxTokens`   | `16000`             | The most output tokens one request may use.                                                                                           |
| `concurrency` | `3`                 | Requests in flight at once.                                                                                                           |

Command-line flags outrank a locale's override, which outranks these.

### An entry of `translation.overrides`

Keyed by locale: `"overrides": { "am-ET": { "thinking": true } }`.

| Option     | What it does                        |
| ---------- | ----------------------------------- |
| `model`    | The model for this locale.          |
| `thinking` | Thinking on or off for this locale. |
| `effort`   | The effort for this locale.         |

### An entry of `translation.providers`

Keyed by the name you use before the colon in a model reference.

| Option      | Default               | What it does                                                                                               |
| ----------- | --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `kind`      | `"openai-compatible"` | The protocol: `"anthropic"` or `"openai-compatible"`.                                                      |
| `baseUrl`   | none                  | The API address. Needed for an OpenAI-compatible provider that is not built in.                            |
| `apiKeyEnv` | none                  | The environment variable holding the key. An empty string sends no key, which is what a local model wants. |

### An entry of `translation.models`

Keyed by model reference: `"openai:gpt-5.2"`.

| Option          | Default        | What it does                                                                                                                                                                                             |
| --------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inputPerMTok`  | required       | Price of input, in US dollars per million tokens.                                                                                                                                                        |
| `outputPerMTok` | required       | Price of output, in US dollars per million tokens.                                                                                                                                                       |
| `label`         | the reference  | The name shown in the plan.                                                                                                                                                                              |
| `tokenizer`     | chosen for you | The measured tokenizer the estimate weighs the target language with: `claude-opus-5-5`, `claude-haiku-4-5`, `o200k_base` or `gemini-3.8-flash`. A model GlotForge cannot place gets the average of them. |

Claude models have built-in prices. Any other model without an entry runs
fine and is estimated at $0, with a warning.

## `voice`

Audio is generated for messages marked `voice`, in every locale that has an
entry in `voices`.

### Voices and models

| Option         | Default         | What it does                                                                                                                                                                                                                                                          |
| -------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `voices`       | `{}`            | The voice for each locale, the source locale included. A string is one voice. A map is a set of named variants, the first being the default. A variant is a voice name, or an object when it needs its own model, style or API. A locale with no entry gets no audio. |
| `model`        | none            | A speech model for every voice, such as `"gemini-3.8-flash-tts"`. Without one, the voice name selects a voice family of Cloud Text-to-Speech.                                                                                                                         |
| `api`          | from `model`    | The API that serves the voices: `"generate-content"` when a model is set, `"text-to-speech"` otherwise.                                                                                                                                                               |
| `style`        | `""`            | Direction for a speech model, in plain words: tone, pace, accent. Voice families ignore it.                                                                                                                                                                           |
| `styles`       | `{}`            | Direction per locale, replacing `style` for that locale.                                                                                                                                                                                                              |
| `speakingRate` | `1`             | Speaking pace, from 0.25 to 2.                                                                                                                                                                                                                                        |
| `location`     | `"global"`      | The location for `generate-content` requests.                                                                                                                                                                                                                         |
| `endpoint`     | from `location` | The host for `generate-content` requests, when the default is not the one to call.                                                                                                                                                                                    |

A variant written as an object takes:

| Option  | What it does                                              |
| ------- | --------------------------------------------------------- |
| `voice` | The voice name. Required.                                 |
| `model` | A speech model for this voice. An empty string uses none. |
| `style` | Direction for this voice, ahead of `styles` and `style`.  |
| `api`   | The API for this voice.                                   |

### Clips and timing

| Option       | Default         | What it does                                                                                                                                                                                                        |
| ------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clips`      | `"sentence"`    | How a message is cut: `"sentence"` makes one clip per sentence, so a changed sentence regenerates alone. `"message"` makes one clip of the whole message, which keeps intonation natural across sentences.          |
| `titles`     | built-in list   | Titles that keep a sentence together when `clips` is `"sentence"`, so "Dr. Smith" is not cut after "Dr.". A list adds to the built-in titles, `{ "only": [...] }` replaces them, and `false` turns the joining off. |
| `wordTiming` | `"auto"`        | How the time of each word is found: `"auto"`, `"marks"`, `"align"`, or `"none"` for clip durations only.                                                                                                            |
| `sttRegion`  | `"us-central1"` | The Speech-to-Text region used for alignment.                                                                                                                                                                       |
| `sttModel`   | `"chirp_2"`     | The Speech-to-Text model used for alignment.                                                                                                                                                                        |
| `format`     | `"MP3"`         | Clip encoding: `"MP3"` or `"LINEAR16"`.                                                                                                                                                                             |
| `mp3Bitrate` | `64`            | Bitrate in kbps for MP3 clips GlotForge encodes itself: 32, 48, 64, 80, 96, 112, 128 or 160.                                                                                                                        |

### Where clips are kept

| Option      | Default               | What it does                                                                                                                                                                                                                        |
| ----------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audioDir`  | `"public/audio/i18n"` | The folder clip files are written to, relative to the app root.                                                                                                                                                                     |
| `storage`   | `{ "type": "local" }` | Where clips are kept. `local` is `audioDir`, committed with the code. `{ "type": "gcs", "bucket": "..." }` keeps them in a Google Cloud Storage bucket.                                                                             |
| `fileNames` | from `storage`        | `"stable"` names a clip by its message, so a regenerated clip replaces the old file. `"fingerprint"` adds a hash of the audio, so a file never changes once written. Local storage defaults to `stable`, a bucket to `fingerprint`. |

A `gcs` storage takes:

| Option         | Default                                  | What it does                           |
| -------------- | ---------------------------------------- | -------------------------------------- |
| `bucket`       | required                                 | The bucket name, without `gs://`.      |
| `prefix`       | none                                     | A folder inside the bucket.            |
| `cacheControl` | `"private, max-age=31536000, immutable"` | The Cache-Control stored on each clip. |

### Credentials

| Option           | Default                            | What it does                                                                                                   |
| ---------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `credentialsEnv` | `"GOOGLE_APPLICATION_CREDENTIALS"` | The environment variable holding a service-account key: a path to the file, or the JSON itself. Checked first. |
| `apiKeyEnv`      | `"GOOGLE_TTS_KEY"`                 | The environment variable holding a Google Cloud API key.                                                       |
| `project`        | from the key file                  | The Google Cloud project. Required with an API key. Also read from `GOOGLE_CLOUD_PROJECT`.                     |

### The estimate and its limits

| Option                 | Default | What it does                                                                                                                                          |
| ---------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pricing`              | `{}`    | Prices for voice families, in US dollars per million characters, keyed by part of a voice name such as `"Chirp3-HD"`. Google's families are built in. |
| `tokenPricing`         | `{}`    | Prices for speech models, as `input` and `output` in US dollars per million tokens, keyed by part of a model name.                                    |
| `audioTokensPerSecond` | `25`    | Audio tokens a speech model bills per second of speech, for the estimate.                                                                             |
| `sttPerMinuteUsd`      | `0.016` | The Speech-to-Text price for the estimate, in US dollars per minute of audio.                                                                         |
| `concurrency`          | `3`     | Requests in flight at once.                                                                                                                           |
