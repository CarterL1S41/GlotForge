# Reference

## Writing translatable code

### `<Trans>` — rich chunks

```tsx
<Trans>Save your changes before leaving.</Trans>
<Trans>Contact <a className="text-brand" href="/support">our team</a> today.</Trans>
<Trans context="verb, as in publish a post">Post</Trans>
```

Inline elements become semantic tags in the catalog (`a` → `<link>`, `b` →
`<bold>`, components → their lowercased name), so the translator sees one full
sentence — `Contact <link>our team</link> today.` — and can reorder freely.
Styles, handlers, and props stay on your original elements.

Rules of thumb:

- Chunks, not pages (the lint rule enforces it).
- Don't conditionally render elements _inside_ a `<Trans>` — split into two
  `<Trans>` chunks instead.
- `context` is free prose written for the translator. Identical source text
  with different contexts = separate catalog entries.

### `<Plural>`

```tsx
<Plural value={count} one="# item" other="# items" _0="No items" />
```

`#` renders the locale-formatted number; `_N` props are exact matches.
Branch text is message grammar, so `{name}` placeholders work with a
`values={{ name }}` prop. Translations may use the categories their language
needs (Russian adds `few`/`many`) — you only write your source language's.

### `t` — strings JSX can't wrap

```tsx
t`Failed to save transaction`;
t`Welcome back, ${user.firstName}`;
t("Wire", { context: "wire as in wire request" });
t({
  message: "{count, plural, one {# item} other {# items}}",
  values: { count },
});
```

Template and plain-string forms are literal text (braces auto-escaped); the
descriptor form's `message` is raw grammar when you need plurals/selects in a
string. Inside components prefer `const t = useT()` (re-renders on locale
change); the global `t` import is for non-component code — on the server use
`createT(locale, catalog)` from `/server` instead.

### `msg` — messages defined before any locale exists

Module-scope constants (nav configs, option lists) evaluate once at import
time — a `t()` there would freeze English into the array forever. Mark those
with `msg` (extracts to the catalog exactly like `t`, returns a descriptor)
and translate at the render site:

```tsx
// config — module scope
const MODULES = [
  { id: "admin", label: msg("Admin", { context: "module name" }) },
];

// render site — live locale
const t = useT();
<span>{t(module.label)}</span>;
```

Internal identifiers (`id: "admin"`) stay plain strings — never translate
keys. And never render a `msg()` result directly; it's a descriptor, not a
string.

### Formatting — no catalog entries needed

```tsx
const { formatDate, formatCurrency, formatNumber } = useFormat();
formatDate(tx.checkDate, "long"); // "5 de septiembre de 2026"
formatCurrency(tx.amount, tx.currency); // "12.345,67 €"
```

Intl ships full CLDR data — translated month names come free.

## The CLI

![A translate run followed by a voice run, with the estimate shown before each](./assets/terminal.svg)

```
npx glotforge extract                          # scan → reconcile manifest → prune orphans
npx glotforge translate                        # fill missing entries (estimate + confirm first)
npx glotforge translate --locale id-ID --yes
npx glotforge translate --include "src/app/audits/**" --dry-run
npx glotforge status
```

`extract` rebuilds the active message set from source on every run (a pure
function of the code — no incremental bookkeeping), adds new hashes, and
prunes dead ones from every catalog. A scoped run (`--include`/`--exclude`)
never prunes entries that have origins in files it didn't scan.

`translate` needs an API key for whichever provider(s) the run uses. For the
default Anthropic provider, set `ANTHROPIC_TRANSLATION_KEY` in the app's
`.env.local` or `.env` (the CLI loads them itself; real env vars win over
file values), or fall back to the SDK's standard resolution
(`ANTHROPIC_API_KEY` / an `ant auth login` profile). Other providers read the
env var named in their config (below). Features:

- **Thinking is ON by default** (`--no-thinking` / `--thinking` force it off
  or on for a run; `--effort low|medium|high|xhigh|max` tunes depth —
  OpenAI-compatible providers clamp `xhigh`/`max` to `high`). Some models
  cannot stop thinking: the Fable models ignore `--no-thinking` with a
  warning, and `claude-opus-5-5` keeps thinking on at effort `medium` unless
  you set an effort yourself.
- **Per-locale model/thinking/effort** via `translation.overrides` in
  `i18n.config.json` — harder languages can run stronger settings (or a
  different provider entirely) while the rest stay cheap; a plain
  `glotforge translate` applies them automatically:

  ```json
  "translation": {
    "model": "claude-sonnet-5-5",
    "thinking": false,
    "overrides": {
      "am-ET": { "thinking": true },
      "yo-NG": { "model": "claude-fable-5", "thinking": true },
      "fr-FR": { "model": "openai:gpt-5.2-mini" }
    }
  }
  ```

  Precedence: CLI flags > per-locale override > global `translation` config.

- **Estimates before spending**: input tokens via a free count-tokens
  endpoint where the provider has one (Anthropic), a calibrated
  chars-per-token ratio elsewhere; output estimated; priced from the model
  table, then a confirmation prompt (`--yes` skips, `--dry-run` estimates
  only). The output estimate is weighed for each target language: the same
  text is about 1.5 times the tokens in Spanish as in English on Claude's
  tokenizer, and about 2.7 times in Amharic. The weights are measured on
  FLORES-200 for 204 languages and several tokenizers (see
  [benchmarks/](../benchmarks/README.md)), then corrected by your own
  catalogs: the more of a locale your project has translated, the more its
  real length ratio counts. The plan prints the weight used for each locale.
  With thinking on, the estimate adds an allowance for it. The allowance is
  per model, measured on real runs where I have them, because models differ
  tenfold in how much they think. An unmeasured model gets a cautious one.
- **Live progress bar**: single line redrawn in place with count, current
  locale/string, and running cost; plain lines when not a TTY.
- **Structural validation**: every translation is parsed and checked against
  the source (same placeholders, same tags; plural categories may differ).
  Failures retry once with feedback, then are skipped and reported — a bad
  answer can never corrupt a catalog.
- **Server-side refusal fallbacks** are enabled on the Anthropic provider,
  so a safety-classifier decline reroutes within the same request instead of
  failing a batch.
- **Crash-safe**: catalogs are written after every batch.
- `--force` retranslates in-scope entries; `--model` overrides the config
  (accepts `provider:model` references).

### Providers & multi-model translation

Model references are `provider:model` — a bare id means the `anthropic`
provider, so `"claude-opus-5-5"` and `"anthropic:claude-opus-5-5"` are the
same.
Two providers are built in:

| Provider    | Protocol                                                                         | Key env var                                      |
| ----------- | -------------------------------------------------------------------------------- | ------------------------------------------------ |
| `anthropic` | Anthropic SDK (prompt caching, thinking, free token counting, refusal fallbacks) | `ANTHROPIC_TRANSLATION_KEY`, then SDK resolution |
| `openai`    | OpenAI chat completions                                                          | `OPENAI_TRANSLATION_KEY`, then `OPENAI_API_KEY`  |

Any OpenAI-compatible endpoint (Ollama, OpenRouter, Groq, LM Studio, a
vLLM box, ...) can be added under `translation.providers`; entries reusing a
built-in name override that built-in's settings:

```json
"translation": {
  "providers": {
    "ollama": { "baseUrl": "http://localhost:11434/v1", "apiKeyEnv": "" },
    "openrouter": { "baseUrl": "https://openrouter.ai/api/v1", "apiKeyEnv": "OPENROUTER_API_KEY" }
  },
  "models": {
    "openai:gpt-5.2": { "inputPerMTok": 1.25, "outputPerMTok": 10 },
    "openrouter:deepseek/deepseek-v4": { "inputPerMTok": 0.3, "outputPerMTok": 1.2 }
  },
  "overrides": {
    "fr-FR": { "model": "openrouter:deepseek/deepseek-v4" },
    "am-ET": { "model": "claude-opus-5-5", "thinking": true }
  }
}
```

`translation.models` supplies pricing for the estimate/actuals display —
Anthropic models ship with built-in pricing (`claude-opus-5-5` default,
`claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-2`,
`claude-fable-5-1`, `claude-opus-5`, `claude-sonnet-5`,
`claude-opus-4-8`, `claude-haiku-4-5`, `claude-fable-5`, with correct
per-model thinking parameter shapes); anything else without an
entry runs fine but reports $0 with a warning. Mixed-provider runs price
each request at its own model's rates.

An entry can also carry `"tokenizer"`, which tells the estimate which
measured tokenizer to weigh the target language with: `claude-opus-5-5`,
`claude-haiku-4-5`, `o200k_base` (OpenAI) or `gemini-3.8-flash`. Claude
models, models on OpenAI's own service and `gemini-3.8-flash` are placed
automatically. Any other model gets the average of the four unless you name
one.

### The loop

```
write copy in JSX  →  glotforge extract  →  glotforge translate  →  glotforge voice  →  commit i18n/ with the code
```

## Devtools & pseudo-locale

`devtoolsAllowed` on the provider is a server-controlled permission (wire it
to a flag on the user record, like `isTranslator`). Allowed users get a
floating 文 button: toggling it on enables a hover inspector (hash, source
text, context, translation status per chunk) and a locale quick-switcher
that includes the **pseudo-locale** — accented, ~40%-widened source text
(`Ţŕáñšáçţîöñš···`) that exposes layout breakage from text expansion without
waiting for real translations.
