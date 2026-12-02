#!/usr/bin/env node
/**
 * Language weights: how long a language runs, and how many tokens a
 * tokenizer spends on each character of it. Measured on FLORES-200, where
 * every language says the same 2,009 sentences.
 *
 *   node benchmarks/measure-weights.mjs lengths
 *   node benchmarks/measure-weights.mjs probe   --provider claude
 *   node benchmarks/measure-weights.mjs density --provider claude --model claude-opus-5-5
 *   node benchmarks/measure-weights.mjs pack
 *
 * See benchmarks/README.md.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const SCRIPT_VERSION = 1;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(HERE, "data");
const DATASET_DIR = path.join(DATA_DIR, "flores200_dataset");
const WEIGHTS_DIR = path.join(HERE, "weights");
const DATASET_URL =
  "https://dl.fbaipublicfiles.com/nllb/flores200_dataset.tar.gz";
/** SHA-256 of the archive the weights were measured from. */
const DATASET_SHA256 =
  "b8b0b76783024b85797e5cc75064eb83fc5288b41e9654dabc7be6ae944011f6";
const SOURCE = "FLORES-200, dev + devtest";
const SPLITS = [
  { dir: "dev", suffix: ".dev", sentences: 997 },
  { dir: "devtest", suffix: ".devtest", sentences: 1012 },
];
/** Sentences sent in one counting request. */
const CHUNK = 250;
/** Counting requests in flight at once. */
const PARALLEL = 4;
const PROBE_LANGUAGES = [
  "eng_Latn",
  "spa_Latn",
  "zho_Hans",
  "amh_Ethi",
  "kor_Hang",
];
const PROBE_SENTENCES = 100;

const require = createRequire(import.meta.url);

/* --------------------------------- dataset --------------------------------- */

function datasetPresent() {
  return SPLITS.every((split) =>
    fs.existsSync(path.join(DATASET_DIR, split.dir)),
  );
}

/** Write the files of a tar archive that sit under `flores200_dataset/`. */
function extractTar(archive) {
  let offset = 0;
  let files = 0;
  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start, length) =>
      header
        .subarray(start, start + length)
        .toString("utf8")
        .replace(/\0.*$/s, "");
    const prefix = field(345, 155);
    const name = (prefix ? `${prefix}/` : "") + field(0, 100);
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1) || "0";
    const body = archive.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;

    // The archive writes its paths as "./flores200_dataset/...".
    const parts = name.split("/").filter((part) => part && part !== ".");
    const inside = parts[0] === "flores200_dataset" && !parts.includes("..");
    const hidden = parts.some((part) => part.startsWith("._"));
    if (type !== "0" || !inside || hidden) continue;
    const target = path.join(DATA_DIR, ...parts);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, body);
    files++;
  }
  return files;
}

async function ensureDataset() {
  if (datasetPresent()) return;
  console.log(
    `FLORES-200 is not in ${path.relative(process.cwd(), DATASET_DIR)}. Downloading it from`,
  );
  console.log(`  ${DATASET_URL}`);
  const res = await fetch(DATASET_URL);
  if (!res.ok)
    throw new Error(`download failed: ${res.status} ${res.statusText}`);
  const packed = Buffer.from(await res.arrayBuffer());
  const sha256 = crypto.createHash("sha256").update(packed).digest("hex");
  if (sha256 !== DATASET_SHA256) {
    throw new Error(
      `the downloaded archive is not the one the weights were measured from, so nothing was unpacked.\n` +
        `  expected SHA-256 ${DATASET_SHA256}\n` +
        `  got      SHA-256 ${sha256}`,
    );
  }
  const files = extractTar(zlib.gunzipSync(packed));
  if (!datasetPresent()) {
    throw new Error(
      "the archive did not contain flores200_dataset/dev and /devtest",
    );
  }
  console.log(`Unpacked ${files} files.\n`);
}

function languageCodes() {
  const { dir, suffix } = SPLITS[1];
  return fs
    .readdirSync(path.join(DATASET_DIR, dir))
    .filter((file) => file.endsWith(suffix))
    .map((file) => file.slice(0, -suffix.length))
    .sort();
}

/** Every sentence of a language, dev first, in the dataset's order. */
function sentencesOf(code) {
  const all = [];
  for (const split of SPLITS) {
    const file = path.join(DATASET_DIR, split.dir, code + split.suffix);
    const lines = fs.readFileSync(file, "utf8").replace(/\r/g, "").split("\n");
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    if (lines.length !== split.sentences) {
      throw new Error(
        `${code}: ${split.dir} has ${lines.length} sentences, expected ${split.sentences}`,
      );
    }
    all.push(...lines);
  }
  return all;
}

/* -------------------------------- tokenizers -------------------------------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Run a counting request again after a rate limit or a server error. */
async function patiently(run) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      const status = err?.status ?? 0;
      // No status means the request never got an answer (a dropped
      // connection); that gets fewer tries than a rate limit.
      const transient = status === 429 || status >= 500 || status === 0;
      if (!transient || attempt >= (status ? 6 : 2)) throw err;
      await sleep(Math.min(60_000, 2000 * 2 ** attempt));
    }
  }
}

function builtFile(relative) {
  const file = path.join(HERE, "..", "dist", relative);
  if (!fs.existsSync(file)) {
    throw new Error(
      `${path.relative(process.cwd(), file)} is missing. Run "npm run build" first.`,
    );
  }
  return require(file);
}

/**
 * One entry per way of counting tokens. `counter(model)` returns a function
 * from text to its token count as that service reports it. To add a
 * tokenizer, add an entry here.
 */
const PROVIDERS = {
  claude: {
    describe:
      "Anthropic's token-counting endpoint (ANTHROPIC_TRANSLATION_KEY or ANTHROPIC_API_KEY)",
    defaultName: (model) => model,
    models: () => Object.keys(builtFile("cli/models.js").MODELS),
    async counter(model) {
      const { default: Anthropic } = await import("@anthropic-ai/sdk");
      const apiKey =
        process.env.ANTHROPIC_TRANSLATION_KEY ?? process.env.ANTHROPIC_API_KEY;
      if (!apiKey)
        throw new Error("set ANTHROPIC_TRANSLATION_KEY or ANTHROPIC_API_KEY");
      const client = new Anthropic({ apiKey, maxRetries: 0 });
      return async (text) => {
        const counted = await client.messages.countTokens({
          model,
          messages: [{ role: "user", content: text }],
        });
        return counted.input_tokens;
      };
    },
  },

  openai: {
    describe:
      "OpenAI's published tokenizer, run on this machine (no key, no network)",
    defaultName: (model) => model,
    models: () => ["o200k_base"],
    async counter(model) {
      let library;
      try {
        library = await import("js-tiktoken");
      } catch {
        throw new Error(
          'js-tiktoken is not installed. Run "npm install -D js-tiktoken".',
        );
      }
      const encoding = library.getEncoding(model);
      return async (text) => encoding.encode(text, [], []).length;
    },
  },

  gemini: {
    describe:
      "Vertex AI's countTokens call (GOOGLE_APPLICATION_CREDENTIALS, a service-account key)",
    defaultName: (model) => model,
    models: () => ["gemini-3.8-flash"],
    async counter(model) {
      const google = builtFile("cli/google.js");
      const config = {
        voice: {
          credentialsEnv: "GOOGLE_APPLICATION_CREDENTIALS",
          apiKeyEnv: "",
          project: "",
          location: process.env.GOOGLE_CLOUD_LOCATION || "global",
        },
      };
      const creds = google.resolveCredentials(config);
      const url =
        `https://${google.generateContentHost(config)}/v1/projects/${encodeURIComponent(creds.project)}` +
        `/locations/${encodeURIComponent(config.voice.location)}/publishers/google/models/${encodeURIComponent(model)}:countTokens`;
      return async (text) => {
        const res = await google.authorizedFetch(creds, url, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text }] }],
          }),
        });
        if (!res.ok) throw await google.googleError(res);
        const data = await res.json();
        if (typeof data.totalTokens !== "number")
          throw new Error("no totalTokens in the answer");
        return data.totalTokens;
      };
    },
  },
};

/**
 * Tokens a request spends on its own framing, not on the text. A single
 * letter is one token everywhere, so whatever a one-letter request costs
 * beyond one is framing.
 */
async function measureOverhead(count) {
  return Math.max(0, (await patiently(() => count("a"))) - 1);
}

/** Token count of a list of sentences, sent as one text. */
async function countSentences(count, overhead, sentences) {
  const text = sentences.join("\n");
  const tokens = (await patiently(() => count(text))) - overhead;
  return { chars: text.length, tokens };
}

/* --------------------------------- commands --------------------------------- */

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", "utf8");
}

async function runLengths() {
  await ensureDataset();
  const languages = {};
  for (const code of languageCodes()) {
    const sentences = sentencesOf(code);
    let chars = 0;
    let codePoints = 0;
    for (const sentence of sentences) {
      chars += sentence.length;
      codePoints += Array.from(sentence).length;
    }
    languages[code] = { chars, codePoints };
  }
  const file = path.join(WEIGHTS_DIR, "lengths.json");
  writeJson(file, {
    source: SOURCE,
    sentences: SPLITS.reduce((sum, split) => sum + split.sentences, 0),
    unit: "chars are UTF-16 code units (JavaScript string length)",
    measured: new Date().toISOString().slice(0, 10),
    script: SCRIPT_VERSION,
    languages,
  });
  const english = languages.eng_Latn.chars;
  const ratio = (code) => (languages[code].chars / english).toFixed(3);
  console.log(
    `Wrote ${path.relative(process.cwd(), file)}: ${Object.keys(languages).length} languages.`,
  );
  console.log("Length against English, for a quick look:");
  for (const code of [
    "spa_Latn",
    "deu_Latn",
    "fra_Latn",
    "zho_Hans",
    "jpn_Jpan",
    "kor_Hang",
    "amh_Ethi",
    "yor_Latn",
  ]) {
    if (languages[code]) console.log(`  ${code}  ${ratio(code)}`);
  }
}

async function runProbe(provider, flags) {
  await ensureDataset();
  const models = flags.models?.length ? flags.models : provider.models();
  const samples = PROBE_LANGUAGES.map((code) => ({
    code,
    sentences: sentencesOf(code).slice(-PROBE_SENTENCES),
  }));
  console.log(
    `Counting the last ${PROBE_SENTENCES} devtest sentences of ${PROBE_LANGUAGES.join(", ")} with ${models.length} model(s).\n`,
  );
  const rows = [];
  for (const model of models) {
    try {
      const count = await provider.counter(model);
      const overhead = await measureOverhead(count);
      const tokens = [];
      for (const sample of samples) {
        tokens.push(
          (await countSentences(count, overhead, sample.sentences)).tokens,
        );
      }
      rows.push({ model, overhead, tokens });
      console.log(
        `  ${model.padEnd(24)} ${tokens.map((n) => String(n).padStart(7)).join("")}   overhead ${overhead}`,
      );
    } catch (err) {
      console.log(
        `  ${model.padEnd(24)} failed: ${String(err?.message ?? err)
          .replace(/\s+/g, " ")
          .slice(0, 160)}`,
      );
    }
  }
  const groups = new Map();
  for (const row of rows) {
    const key = row.tokens.join(",");
    groups.set(key, [...(groups.get(key) ?? []), row.model]);
  }
  console.log(
    `\n${groups.size} distinct tokenizer(s) among the models that answered:`,
  );
  for (const members of groups.values()) console.log(`  ${members.join(", ")}`);
}

async function runDensity(providerName, provider, flags) {
  await ensureDataset();
  const model = flags.model ?? provider.models()[0];
  const name = flags.name ?? provider.defaultName(model);
  const file = path.join(WEIGHTS_DIR, `${name}.json`);
  const count = await provider.counter(model);
  const overhead = await measureOverhead(count);

  const codes = flags.only?.length ? flags.only : languageCodes();
  const existing =
    !flags.force && fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, "utf8"))
      : null;
  const reusable =
    existing &&
    existing.countedWith === model &&
    existing.script === SCRIPT_VERSION
      ? existing.languages
      : {};
  const result = {
    tokenizer: name,
    provider: providerName,
    countedWith: model,
    models: flags.covers?.length ? flags.covers : (existing?.models ?? [model]),
    source: SOURCE,
    sentences: SPLITS.reduce((sum, split) => sum + split.sentences, 0),
    chunkSentences: CHUNK,
    overheadPerRequest: overhead,
    unit: "chars are UTF-16 code units (JavaScript string length), newlines between sentences included",
    measured: new Date().toISOString().slice(0, 10),
    script: SCRIPT_VERSION,
    languages: { ...reusable },
  };

  console.log(
    `Counting ${codes.length} language(s) with ${model} (overhead ${overhead} tokens per request).`,
  );
  const failed = [];
  let done = 0;
  for (const code of codes) {
    done++;
    if (result.languages[code]) continue;
    const sentences = sentencesOf(code);
    const chunks = [];
    for (let i = 0; i < sentences.length; i += CHUNK)
      chunks.push(sentences.slice(i, i + CHUNK));
    try {
      const totals = { chars: 0, tokens: 0 };
      for (let i = 0; i < chunks.length; i += PARALLEL) {
        const counted = await Promise.all(
          chunks
            .slice(i, i + PARALLEL)
            .map((chunk) => countSentences(count, overhead, chunk)),
        );
        for (const part of counted) {
          totals.chars += part.chars;
          totals.tokens += part.tokens;
        }
      }
      result.languages[code] = totals;
      writeJson(file, { ...result, languages: sorted(result.languages) });
      console.log(
        `  ${String(done).padStart(3)}/${codes.length}  ${code}  ${(totals.tokens / totals.chars).toFixed(4)} tokens per char`,
      );
    } catch (err) {
      failed.push(code);
      console.log(
        `  ${String(done).padStart(3)}/${codes.length}  ${code}  failed: ${String(
          err?.message ?? err,
        )
          .replace(/\s+/g, " ")
          .slice(0, 160)}`,
      );
    }
  }
  writeJson(file, { ...result, languages: sorted(result.languages) });
  console.log(
    `\nWrote ${path.relative(process.cwd(), file)}: ${Object.keys(result.languages).length} languages.`,
  );
  if (failed.length) {
    console.log(
      `${failed.length} failed (${failed.join(", ")}). Run the same command again to fill them in.`,
    );
    process.exitCode = 1;
  }
}

/**
 * Write the table the translate estimate ships with, from the weights
 * files. Nothing is measured here.
 */
function runPack() {
  const read = (name) =>
    JSON.parse(fs.readFileSync(path.join(WEIGHTS_DIR, name), "utf8"));
  const lengths = read("lengths.json");
  const codes = Object.keys(lengths.languages).sort();
  const tokenizers = fs
    .readdirSync(WEIGHTS_DIR)
    .filter((name) => name.endsWith(".json") && name !== "lengths.json")
    .sort()
    .map(read);
  if (!tokenizers.length)
    throw new Error("no tokenizer has been measured yet: run density first");
  for (const tokenizer of tokenizers) {
    const missing = codes.filter((code) => !tokenizer.languages[code]);
    if (missing.length) {
      throw new Error(
        `${tokenizer.tokenizer} is missing ${missing.length} language(s): ${missing.slice(0, 5).join(", ")}`,
      );
    }
  }
  const row = (code) => [
    lengths.languages[code].chars,
    ...tokenizers.map(({ languages }) =>
      Number((languages[code].tokens / languages[code].chars).toFixed(4)),
    ),
  ];
  const lines = [
    "/**",
    ` * Language weights measured on ${lengths.source}: ${lengths.sentences.toLocaleString("en-US")}`,
    " * sentences that every language says. Generated from benchmarks/weights/ by",
    " * `node benchmarks/measure-weights.mjs pack`. Do not edit by hand.",
    " */",
    "",
    "/** The measured tokenizers, in the order of the density columns below. */",
    `export const TOKENIZERS: readonly string[] = ${JSON.stringify(tokenizers.map((t) => t.tokenizer))};`,
    "",
    "/** The models known to use each tokenizer. */",
    "export const TOKENIZER_MODELS: Readonly<Record<string, readonly string[]>> = {",
    ...tokenizers.map(
      (t) => `  ${JSON.stringify(t.tokenizer)}: ${JSON.stringify(t.models)},`,
    ),
    "};",
    "",
    "/**",
    " * Per FLORES-200 language: characters in those sentences, then tokens per",
    " * character on each tokenizer.",
    " */",
    "export const LANGUAGE_WEIGHTS: Readonly<Record<string, readonly number[]>> = {",
    ...codes.map((code) => `  ${code}: ${JSON.stringify(row(code))},`),
    "};",
    "",
  ];
  const file = path.join(HERE, "..", "src", "cli", "weights-data.ts");
  fs.writeFileSync(file, lines.join("\n"), "utf8");
  console.log(
    `Wrote ${path.relative(process.cwd(), file)}: ${codes.length} languages, ${tokenizers.length} tokenizers (${tokenizers.map((t) => t.tokenizer).join(", ")}).`,
  );
}

function sorted(record) {
  return Object.fromEntries(
    Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/* ----------------------------------- main ----------------------------------- */

const HELP = `Language weights from FLORES-200.

  lengths                         Characters per language. Offline.
  probe   --provider <name>       Five languages across a provider's models,
          [--models a,b]          to see which of them share a tokenizer.
  density --provider <name>       Tokens per character for all 204 languages.
          [--model id]            The model to count with.
          [--name file-name]      Name of the weights file (default: the model).
          [--covers a,b]          Every model that shares this tokenizer, as
                                  the probe grouped them (default: the model).
          [--only code,code]      Only these FLORES codes.
          [--force]               Count again what the file already has.
  pack                            Write src/cli/weights-data.ts, the table the
                                  estimate ships with, from the weights files.

Providers:
${Object.entries(PROVIDERS)
  .map(([name, provider]) => `  ${name.padEnd(8)} ${provider.describe}`)
  .join("\n")}

The dataset is read from benchmarks/data/flores200_dataset and downloaded
there the first time.`;

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const name = arg.slice(2);
    if (name === "force") flags.force = true;
    else if (name === "models" || name === "only" || name === "covers")
      flags[name] = (argv[++i] ?? "").split(",").filter(Boolean);
    else flags[name] = argv[++i];
  }
  return flags;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  if (command === "lengths") return runLengths();
  if (command === "pack") return runPack();
  if (command === "probe" || command === "density") {
    const provider = PROVIDERS[flags.provider];
    if (!provider) {
      throw new Error(
        `--provider must be one of: ${Object.keys(PROVIDERS).join(", ")}`,
      );
    }
    return command === "probe"
      ? runProbe(provider, flags)
      : runDensity(flags.provider, provider, flags);
  }
  console.log(HELP);
}

main().catch((err) => {
  console.error(`\n${err?.message ?? err}`);
  process.exit(1);
});
