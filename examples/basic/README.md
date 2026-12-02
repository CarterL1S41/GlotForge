# Basic example

What GlotForge produces from eight strings: ten languages of translation and
the greeting spoken in eleven. I wrote two files here, `src/app.tsx` and
`i18n.config.json`. The CLI wrote the rest, apart from `listen.html`, a
small page for playing the clips.

This is output to read, not an app to run.

![One sentence in the code becoming ten translations](../../docs/assets/every-language.svg)

## Listen

One clip for each language and voice. On GitHub each is a link that
downloads the file; a Markdown viewer that allows audio shows a player.

| Language   | What is said                 | Female voice                                                                                                                            | Male voice                                                                                                                          |
| ---------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| English    | Hello, I am GlotForge.       | <audio controls preload="none" src="audio/en-US/dar1fx19k3-female-0.mp3"><a href="audio/en-US/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/en-US/dar1fx19k3-male-0.mp3"><a href="audio/en-US/dar1fx19k3-male-0.mp3">clip</a></audio> |
| Spanish    | Hola, soy GlotForge.         | <audio controls preload="none" src="audio/es-ES/dar1fx19k3-female-0.mp3"><a href="audio/es-ES/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/es-ES/dar1fx19k3-male-0.mp3"><a href="audio/es-ES/dar1fx19k3-male-0.mp3">clip</a></audio> |
| French     | Bonjour, je suis GlotForge.  | <audio controls preload="none" src="audio/fr-FR/dar1fx19k3-female-0.mp3"><a href="audio/fr-FR/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/fr-FR/dar1fx19k3-male-0.mp3"><a href="audio/fr-FR/dar1fx19k3-male-0.mp3">clip</a></audio> |
| German     | Hallo, ich bin GlotForge.    | <audio controls preload="none" src="audio/de-DE/dar1fx19k3-female-0.mp3"><a href="audio/de-DE/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/de-DE/dar1fx19k3-male-0.mp3"><a href="audio/de-DE/dar1fx19k3-male-0.mp3">clip</a></audio> |
| Portuguese | Olá, eu sou o GlotForge.     | <audio controls preload="none" src="audio/pt-BR/dar1fx19k3-female-0.mp3"><a href="audio/pt-BR/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/pt-BR/dar1fx19k3-male-0.mp3"><a href="audio/pt-BR/dar1fx19k3-male-0.mp3">clip</a></audio> |
| Japanese   | こんにちは、GlotForgeです。  | <audio controls preload="none" src="audio/ja-JP/dar1fx19k3-female-0.mp3"><a href="audio/ja-JP/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/ja-JP/dar1fx19k3-male-0.mp3"><a href="audio/ja-JP/dar1fx19k3-male-0.mp3">clip</a></audio> |
| Korean     | 안녕하세요, GlotForge입니다. | <audio controls preload="none" src="audio/ko-KR/dar1fx19k3-female-0.mp3"><a href="audio/ko-KR/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/ko-KR/dar1fx19k3-male-0.mp3"><a href="audio/ko-KR/dar1fx19k3-male-0.mp3">clip</a></audio> |
| Chinese    | 您好，我是 GlotForge。       | <audio controls preload="none" src="audio/zh-CN/dar1fx19k3-female-0.mp3"><a href="audio/zh-CN/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/zh-CN/dar1fx19k3-male-0.mp3"><a href="audio/zh-CN/dar1fx19k3-male-0.mp3">clip</a></audio> |
| Arabic     | مرحبًا، أنا GlotForge.       | <audio controls preload="none" src="audio/ar-SA/dar1fx19k3-female-0.mp3"><a href="audio/ar-SA/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/ar-SA/dar1fx19k3-male-0.mp3"><a href="audio/ar-SA/dar1fx19k3-male-0.mp3">clip</a></audio> |
| Hindi      | नमस्ते, मैं GlotForge हूँ।   | <audio controls preload="none" src="audio/hi-IN/dar1fx19k3-female-0.mp3"><a href="audio/hi-IN/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/hi-IN/dar1fx19k3-male-0.mp3"><a href="audio/hi-IN/dar1fx19k3-male-0.mp3">clip</a></audio> |
| Swahili    | Habari, mimi ni GlotForge.   | <audio controls preload="none" src="audio/sw-KE/dar1fx19k3-female-0.mp3"><a href="audio/sw-KE/dar1fx19k3-female-0.mp3">clip</a></audio> | <audio controls preload="none" src="audio/sw-KE/dar1fx19k3-male-0.mp3"><a href="audio/sw-KE/dar1fx19k3-male-0.mp3">clip</a></audio> |

To hear them with the words lighting up as they are spoken, clone the repo
and open `listen.html` in this folder in a browser. It needs no server.

## What is here

| File                 | What it is                                                                 |
| -------------------- | -------------------------------------------------------------------------- |
| `src/app.tsx`        | The eight strings, one for each way of marking text                        |
| `i18n.config.json`   | The settings: locales, the app description, a glossary, the voices         |
| `i18n/messages.json` | What `extract` found, keyed by content hash                                |
| `i18n/catalog/`      | The translations, one file per language                                    |
| `i18n/voice/`        | The audio catalogs: each clip, and when each word starts and ends          |
| `audio/`             | The clips, as MP3                                                          |
| `prompt.md`          | The exact request sent to the model for Spanish                            |
| `listen.html`        | A page that plays the clips with read-along, built from the audio catalogs |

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
