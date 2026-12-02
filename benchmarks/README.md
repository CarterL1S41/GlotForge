# Benchmarks

Measurements GlotForge's numbers come from, with the script that produced
them so you can run it yourself.

## Language weights

The same sentence costs a different amount in every language. Spanish runs
longer than English, Chinese runs shorter, and a tokenizer spends far more
tokens on a character of Amharic than on a character of English. A cost
estimate that ignores the target language is wrong by that much.

`measure-weights.mjs` measures both halves on
[FLORES-200](https://github.com/facebookresearch/flores), where 204
languages each say the same 2,009 sentences:

- **Length**: characters per language. It is the same whatever model you
  use. Stored in `weights/lengths.json`.
- **Density**: tokens per character, per language. It depends on the
  tokenizer, so there is one file per tokenizer in `weights/`.

Each file holds raw totals (characters and tokens), the model it was counted
with, the date and the script version. Ratios are worked out from the totals
when they are used.

### Running it

```sh
npm run build
node benchmarks/measure-weights.mjs lengths
node benchmarks/measure-weights.mjs probe   --provider claude
node benchmarks/measure-weights.mjs density --provider claude --model claude-opus-5-5
node benchmarks/measure-weights.mjs pack
```

`lengths` needs no key. `probe` counts five languages with each of a
provider's models and tells you which models share a tokenizer, so you know
how many full runs are worth doing. `density` counts all 204 languages,
saves after each one, and picks up where it stopped if you run it again.
`pack` writes `src/cli/weights-data.ts`, the table `glotforge translate`
ships with, from the files in `weights/`. That file is generated; a test
fails if it and the weights files disagree.

| Provider | Counts with                                   | Needs                                                    |
| -------- | --------------------------------------------- | -------------------------------------------------------- |
| `claude` | Anthropic's token-counting endpoint           | `ANTHROPIC_TRANSLATION_KEY` or `ANTHROPIC_API_KEY`       |
| `openai` | OpenAI's published tokenizer, on your machine | `npm install -D js-tiktoken`                             |
| `gemini` | Vertex AI's countTokens call                  | `GOOGLE_APPLICATION_CREDENTIALS` (a service-account key) |

Counting is free on all three at the time of writing: the two endpoints do
not bill for it, and the OpenAI tokenizer never leaves your machine. Check
your provider's pricing before a full run if that matters to you.

A counting request spends a few tokens on its own framing. The script
measures that with a one-letter request and subtracts it from every count.

### The dataset

The script reads `benchmarks/data/flores200_dataset` and downloads the
official archive there the first time. That folder is not committed. The
download is checked against a pinned SHA-256 before anything is unpacked, so
a changed or tampered archive stops the script. If you already have the
dataset, copy it there and nothing is downloaded; a copy you place there
yourself is not checked.

FLORES-200 is the work of the NLLB team at Meta AI and is licensed
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Only
numbers measured from it are kept in this repository, none of its text.

### Adding a tokenizer

A provider is one entry in `PROVIDERS` at the top of the script: a function
that takes a model name and returns a function from text to a token count.
Add yours, run `density`, and you have a weights file for it.
