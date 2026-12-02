# Spoken audio

![The greeting in five languages, each word lighting up as it is spoken](./assets/read-along.svg)

Any static message can be spoken. Mark it with `voice` — a key the app will
play it by, or bare for audio without a key:

```tsx
<Trans voice="intro">Welcome to the training. Click next to begin.</Trans>
<Trans voice>Thank you.</Trans>
msg("Read the passage aloud.", { voice: "step-1" })
t("Done.", { voice: true })
```

The marker is not part of the hash, so adding it never retranslates
anything. Keys are unique per app (`extract` stops on a duplicate). Spoken
text must be fixed: a `{placeholder}`, plural or select makes the message
unspeakable, and `extract` says so and ignores the marker. Inline tags are
fine — their words are spoken in place.

## Config

```json
"voice": {
  "voices": {
    "en-US": { "female": "en-US-Chirp3-HD-Aoede", "male": "en-US-Chirp3-HD-Charon" },
    "es-ES": { "female": "es-ES-Chirp3-HD-Kore", "male": "es-ES-Chirp3-HD-Puck" },
    "fr-FR": "fr-FR-Neural2-A"
  },
  "format": "MP3",
  "speakingRate": 1,
  "clips": "sentence",
  "audioDir": "public/audio/i18n",
  "wordTiming": "auto"
}
```

- `voices` — Google Cloud voices per locale, the source
  locale included. A string is one voice; a map is a set of named
  **variants** the user can choose between (names are yours: `female` /
  `male`, `narrator` / `child`), the first being the default. Each variant
  is synthesized and timed separately, so two variants cost twice the
  characters. The voice name picks the family: Chirp 3 HD, Neural2,
  WaveNet, Standard. A locale without a voice gets no audio, which is how
  languages Chirp 3 does not cover fall back to an older family or stay
  silent.
- `format` — `MP3` (default, about a twelfth the bytes of `LINEAR16`) or
  `LINEAR16` (uncompressed WAV).
- `clips` — how a message is cut into clips. `sentence` (default) makes one
  clip per sentence, so a changed sentence regenerates alone. `message`
  makes one clip of the whole message: the voice hears every sentence in
  context, which keeps its intonation natural from one sentence to the
  next. Changing it regenerates every entry.
- `titles` — titles that keep a sentence together when `clips` is
  `sentence`. A full stop after a title and before a name ("Dr. Smith")
  reads as the end of a sentence, which would give "Dr." a clip of its
  own. Common titles in English, Spanish, Portuguese, French, German and
  Italian are built in. Write titles without the full stop; case does not
  matter. A list adds to the built-in ones (`["Lic", "Mtro"]`),
  `{ "only": ["Dr", "Lic"] }` replaces them, and `false` turns the joining
  off. Changing it regenerates only the messages it affects.
- `audioDir` — where clips are written, relative to the app root. The
  default lands under Next.js `public/`, served at `/audio/i18n`, which is
  the provider's `audioBaseUrl` default.
- `wordTiming` — how per-word offsets are obtained. `auto` (default) uses
  SSML mark timepoints for families that honour them (Neural2, WaveNet,
  Standard) and Speech-to-Text alignment for the rest: Chirp 3 HD ignores
  marks, so each clip is run back through Speech-to-Text V2 (`chirp_2`,
  word offsets on) and the known words are placed onto what it heard. A
  word the recogniser dropped is interpolated between its neighbours and
  flagged `estimated`. `marks`, `align` and `none` force one method;
  `sttRegion` (default `us-central1`) and `sttModel` tune alignment.
- `project`, `credentialsEnv`, `apiKeyEnv` — see credentials below.

## Speech models

Set `model` and the voices are spoken by a generative speech model in
place of a voice family:

```json
"voice": {
  "model": "gemini-3.8-flash-tts",
  "style": "A warm, clear narrator. Unhurried.",
  "styles": {
    "pt-PT": "A warm, clear narrator. European Portuguese, as spoken in Portugal."
  },
  "voices": {
    "en-US": { "female": "Kore", "male": "Charon" },
    "pt-PT": { "female": "Kore", "male": "Charon" },
    "yo-NG": { "female": { "voice": "Kore", "style": "Slow and clear." } },
    "de-DE": { "female": { "voice": "de-DE-Neural2-F", "model": "" } }
  }
}
```

- `model` — the speech model for every voice. A voice is then the model's
  speaker name (`Kore`), not a family voice name. Leave it out and nothing
  changes: voice names select a family as before.
- `style` — direction in plain words: tone, pace, accent, delivery. It is
  sent with every clip, and changing it regenerates the entries it applies
  to. Voice families take no direction and ignore it.
- `styles` — a style per locale, replacing `style` for that locale. A
  model that detects the language from the text has no language setting,
  so accent and dialect go here.
- A variant can be an object, `{ "voice", "model", "style", "api" }`, when
  one voice needs its own settings. `"model": ""` puts that voice back on
  a voice family, so one config can mix both.
- `api` — which Google API serves the voices. `generate-content` is the
  default when a model is set; `text-to-speech` sends the model through
  Cloud Text-to-Speech as `modelName`, for the speech models that API
  serves. Without a model it is always `text-to-speech`.
- `location` (default `global`) and `endpoint` — where `generate-content`
  requests go. A regional location is called on its regional host;
  `endpoint` names a host outright.
- `mp3Bitrate` — a `generate-content` model returns uncompressed audio.
  With `format: "MP3"` GlotForge encodes each clip itself at this bitrate
  in kbps (default `64`; 32, 48, 64, 80, 96, 112, 128 or 160). With
  `format: "LINEAR16"` the clips stay WAV and nothing is encoded.

A speech model takes plain text, so word timing always comes from
Speech-to-Text alignment, and `speakingRate` is not applied through
`generate-content`: set the pace in `style`. Angle-bracket cues the model
understands, such as `<short pause>`, cannot be written in a message,
because `<` opens an inline tag there.

## Credentials

`glotforge voice` authenticates with a service account or an API key, in
that order, read from the app's `.env.local` / `.env` or the environment:

| Env var                          | Holds                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `GOOGLE_APPLICATION_CREDENTIALS` | path to a service-account key file, or the key JSON itself                            |
| `GOOGLE_TTS_KEY`                 | a Google Cloud API key — then `voice.project` (or `GOOGLE_CLOUD_PROJECT`) is required |

Enable the Cloud Text-to-Speech API, plus the Speech-to-Text API when word
timing is aligned. Pricing for the estimate is built in per family (Chirp 3
HD $30 per million characters, Neural2 $16, WaveNet and Standard $4;
alignment about $0.016 per minute); override with `voice.pricing` and
`voice.sttPerMinuteUsd`.

A `generate-content` speech model is called on the Vertex AI API, which
must be enabled for the project, and is billed by the token. The estimate
uses list prices per million tokens for the models GlotForge knows; set or
override them with `voice.tokenPricing`
(`{ "gemini-3.8-flash-tts": { "input": 1, "output": 18 } }`). Before a run
the audio is estimated at `voice.audioTokensPerSecond` tokens per second
of speech (default 25); the cost reported afterwards uses the token counts
the API returns.

## Running it

```
npx glotforge voice                 # estimate + confirm, then generate what is missing or stale
npx glotforge voice --locale es-ES --yes
npx glotforge voice --dry-run
npx glotforge voice --force         # regenerate everything in scope
```

Each voiced message becomes one clip per sentence per variant (locale-aware
sentence splitting, so Japanese and Thai split correctly), or one clip per
variant with `"clips": "message"`. Clips are named
`<hash>-<variant>-<n>.mp3` under `<audioDir>/<locale>/`. The audio catalog
records, per clip, its text, its duration, and the word offsets in
milliseconds. An entry is regenerated when its voice, format, pace, clip
setting or translated text changes; everything else is left alone. Translations must
exist first — run `translate` before `voice`. `status` reports audio
coverage per locale and how many entries are word-timed.

## Keeping clips in a bucket

A large audio library does not have to live in the repository. Set
`voice.storage` and the clips go to a Google Cloud Storage bucket; the
audio catalogs stay in `i18n/voice/` and are still committed, so they
still say what exists and nothing is generated twice.

```json
"voice": {
  "storage": { "type": "gcs", "bucket": "my-audio", "prefix": "i18n" }
}
```

- `storage` — `{ "type": "local" }` (default) writes under `audioDir`.
  `{ "type": "gcs", "bucket", "prefix", "cacheControl" }` uploads to
  `gs://<bucket>/<prefix>/<locale>/` and writes nothing locally. It needs
  a service account that can read and write objects in the bucket; an API
  key cannot. `cacheControl` is stored on each clip and defaults to
  `private, max-age=31536000, immutable`.
- `fileNames` — `stable` names a clip `<hash>-<variant>-<n>.mp3`, so a
  regenerated clip replaces the old file. `fingerprint` adds a short hash
  of the audio (`<hash>-<variant>-<n>.<fingerprint>.mp3`), so a file never
  changes once written and a browser can cache it for good. The default
  is `stable` for local storage and `fingerprint` for a bucket.

```
npx glotforge voice --sync          # upload clips in audioDir that the bucket lacks
npx glotforge voice --prune         # delete bucket files no catalog records
```

`--sync` moves an existing library: it uploads every clip the catalogs
record that is in `audioDir` and not yet in the bucket, under the names
it already has, and generates nothing. The local copies can be deleted
afterwards. `--prune` is separate from generation on purpose: with a
bucket, a regenerated or dropped clip's old file is left in place,
because a build deployed earlier may still play it. Run `--prune` once
nothing deployed refers to the old files. Both take `--locale` and
`--dry-run`.

The app decides how the clips reach the browser. The player asks for
`<audioBaseUrl>/<file>`, where `<file>` is the path in the catalog
(`es-ES/1abc-female-0.3f9a2c41de.mp3`), so point `audioBaseUrl` at
whatever serves `<prefix>/<file>` from the bucket: a public bucket or a
CDN in front of it, or a route in your own server that checks the
request and streams the object, which keeps the bucket private. With
fingerprinted names that route can answer with a long `Cache-Control`.

When that address is on another origin than the page, give the provider
`audioCrossOrigin="anonymous"` (or `"use-credentials"` when the host
needs the user's cookies) and have the host answer with CORS headers.
The player then requests the clips as CORS media, which is what lets a
`volume` above `1` amplify them. Without it the clips still play, at a
volume held to `1`.

## Playing it

The provider loads the audio catalog for the active locale (the source
locale too) when you give it a loader:

```tsx
<I18nProvider
  ...
  loadVoiceManifest={(l) => import(`@/i18n/voice/${l}.json`).then((m) => m.default)}
  audioBaseUrl="/audio/i18n"
>
```

`useVoicePlayer` plays a message's clips in sequence and reports the clip
and word being spoken. Pass the word index to `<Trans highlight>` and every
word renders in a `<span data-voice-word={n}>`, the current one also
carrying `data-voice-active`:

```tsx
const player = useVoicePlayer("intro");

<p>
  <Trans voice="intro" highlight={player.word}>
    Welcome to the training. Click next to begin.
  </Trans>
</p>
<button onClick={player.toggle} disabled={!player.available}>
  {player.status === "playing" ? t`Pause` : t`Listen`}
</button>
```

```css
[data-voice-active] {
  background: #fde68a;
  border-radius: 2px;
}
```

`player` also exposes `status`, `clip`, `currentMs`, `durationMs`, `play`,
`pause`, `stop`, `seekToClip(n)` and `seekToWord(n)`; `useVoice(ref)` returns
the resolved clips (with URLs) for custom players. A ref is a voice key, a
`msg()` descriptor, or a raw hash. Entries without word timing still report
the clip index, so sentence-level highlighting always works.

`useVoicePlayer(ref, { rate, volume })` sets the playback speed and the
loudness. `volume` runs from `0` (silent) through `1` (the clip as
recorded); above `1` the clip is amplified through Web Audio, which needs
the clips served from the page's own origin.

**Your own player.** Nothing requires `useVoicePlayer`. `resolveVoice`
turns an audio catalog and a message into plain data, with no React, and
`voiceWordAt` tells you which word a playback position falls on:

```ts
import { resolveVoice, voiceWordAt } from "glotforge";
import catalog from "../i18n/voice/en-US.json";

const voice = resolveVoice(catalog, "intro", {
  audioBaseUrl: "/audio/i18n",
  variant: "female",
});
if (voice) {
  const clip = voice.clips[0];
  const audio = new Audio(clip.url);
  audio.ontimeupdate = () =>
    highlight(voiceWordAt(clip, audio.currentTime * 1000));
  void audio.play();
}
```

Each clip carries its `url`, `text`, `durationMs`, `words` (start and end
in milliseconds), `wordOffset` (its first word's index in the whole
message) and `offsetMs` (its start on the message's timeline).

**Letting the user pick a voice.** When a locale configures variants, the
provider keeps the user's preference:

```tsx
const { voiceVariant, setVoiceVariant } = useI18n();
const variants = useVoiceVariants(); // e.g. ["female", "male"] for the active locale

{
  variants.map((name) => (
    <button
      key={name}
      onClick={() => setVoiceVariant(name)}
      aria-pressed={voiceVariant === name}
    >
      {name}
    </button>
  ));
}
```

The preference is stored locally and applies to every player. A locale that
lacks the chosen variant plays its first one; `player.voice.variant` tells
you which was used. `useVoicePlayer(ref, { variant })` overrides the
preference for one player.

Word numbering is shared between the CLI and the renderer, and both count
words across the whole message, so inline elements never change the count.
A word that crosses one — `<b>un</b>related`, or a link followed directly
by a full stop — renders as two spans with the same `data-voice-word`
number, and they highlight together. Once a message's audio is loaded,
the page takes its word boundaries from the audio catalog, so they are
the ones the audio was timed with even in scripts written without spaces,
where browsers do not all agree on where a word ends. Before that, or
for a message with no audio, it splits the words itself.
