# How it fits together

Your UI text lives directly in the source code — no keys, no registry file.
Catalogs are keyed by a content hash of the source text (plus optional
context), a build-time loader bakes the hashes in so the runtime never
hashes or re-serializes anything, and an AI-powered CLI fills the catalogs
with glossary and context steering. Mark a message `voice` and the same CLI
generates spoken audio for it in every language, with per-word timing for
read-along highlighting.

English is the default source language, but any `sourceLocale` works — write
your copy in the language your team thinks in.

| Piece          | Import             | Job                                                          |
| -------------- | ------------------ | ------------------------------------------------------------ |
| Runtime        | `glotforge`        | `<Trans>`, `<Plural>`, `t`, provider, Intl helpers, devtools |
| Server helpers | `glotforge/server` | cookie reading, `pickLocale`, per-request `createT`          |
| Loader         | `glotforge/loader` | build-time hash/message injection (zero runtime hashing)     |
| ESLint plugin  | `glotforge/eslint` | untranslated text cannot merge; `<Trans>` stays chunk-sized  |
| CLI            | `npx glotforge`    | extract / translate / voice / status                         |

## Where translations live (and why they're committed)

Each app owns an `i18n/` directory, **committed to git — never gitignored**:

```
i18n/messages.json          hash -> { message, context?, origins, voice? }   (the manifest)
i18n/catalog/es-ES.json     hash -> translated string                        (one per locale)
i18n/catalog/id-ID.json
i18n/voice/en-US.json       variants + voice keys + hash -> variant -> clips with word timing
i18n/voice/es-ES.json                                                        (one per voiced locale)
public/audio/i18n/es-ES/    <hash>-<variant>-<n>.mp3, one file per sentence per voice
```

The committed catalogs ARE the translation cache. `glotforge translate` only
fills hashes missing from a catalog, so nothing already translated is ever
paid for or regenerated again. When source text changes, its hash changes —
the old entry is pruned (git history keeps it) and only the new string is
translated. There is no graveyard file: a git revert restores code and
translations in the same commit. Audio catalogs and clip files follow the
same rule: generated once, committed, pruned with their message. A large
audio library can keep its clip files in a storage bucket instead, with
only the catalogs committed (see [Keeping clips in a bucket](./voice.md#keeping-clips-in-a-bucket)).
