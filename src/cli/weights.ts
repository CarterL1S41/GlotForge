/**
 * Language weights for the translate estimate.
 *
 * The same text costs a different number of tokens in every language: it
 * runs longer or shorter than the source, and a tokenizer spends more or
 * fewer tokens on each character of it. Both halves are measured on
 * FLORES-200 (benchmarks/measure-weights.mjs) and shipped in
 * weights-data.ts. A project's own catalogs then correct the length half,
 * because they are that project's real text.
 */

import type { Catalog, Manifest } from "../shared/types";
import { LANGUAGE_WEIGHTS, TOKENIZERS, TOKENIZER_MODELS } from "./weights-data";

export interface WeightTable {
  /** The measured tokenizers, in the order of the density columns. */
  tokenizers: readonly string[];
  /** The models known to use each tokenizer. */
  models: Readonly<Record<string, readonly string[]>>;
  /** FLORES-200 code → [characters, tokens per character for each tokenizer]. */
  languages: Readonly<Record<string, readonly number[]>>;
}

export const SHIPPED_WEIGHTS: WeightTable = {
  tokenizers: TOKENIZERS,
  models: TOKENIZER_MODELS,
  languages: LANGUAGE_WEIGHTS,
};

/**
 * The base table counts as this many characters of source text. A project
 * that has translated as much weighs equally with it; more, and the
 * project's own length ratio takes over.
 */
export const PROJECT_PARITY_CHARS = 5000;

/** The tokenizer of a Claude model no weights file names. */
export const CLAUDE_TOKENIZER = "claude-opus-5-5";
/** The tokenizer of a model on OpenAI's own service no weights file names. */
export const OPENAI_TOKENIZER = "o200k_base";

/* ------------------------------ locale matching ------------------------------ */

/**
 * The language subtags that mean each FLORES-200 language. Where a language
 * is written in several scripts, the one listed first is what a locale
 * with no script of its own gets. A subtag with a region ("fa-AF") matches
 * only that region.
 */
const FLORES_TAGS: Record<string, string> = {
  ace_Latn: "ace",
  ace_Arab: "ace",
  acm_Arab: "acm",
  acq_Arab: "acq",
  aeb_Arab: "aeb",
  afr_Latn: "af",
  ajp_Arab: "ajp",
  aka_Latn: "ak",
  als_Latn: "sq als",
  amh_Ethi: "am",
  apc_Arab: "apc",
  arb_Arab: "ar arb",
  arb_Latn: "ar arb",
  ars_Arab: "ars",
  ary_Arab: "ary",
  arz_Arab: "arz",
  asm_Beng: "as",
  ast_Latn: "ast",
  awa_Deva: "awa",
  ayr_Latn: "ay ayr",
  azj_Latn: "az azj",
  azb_Arab: "az azb",
  bak_Cyrl: "ba",
  bam_Latn: "bm",
  ban_Latn: "ban",
  bel_Cyrl: "be",
  bem_Latn: "bem",
  ben_Beng: "bn",
  bho_Deva: "bho",
  bjn_Latn: "bjn",
  bjn_Arab: "bjn",
  bod_Tibt: "bo",
  bos_Latn: "bs",
  bug_Latn: "bug",
  bul_Cyrl: "bg",
  cat_Latn: "ca",
  ceb_Latn: "ceb",
  ces_Latn: "cs",
  cjk_Latn: "cjk",
  ckb_Arab: "ckb",
  crh_Latn: "crh",
  cym_Latn: "cy",
  dan_Latn: "da",
  deu_Latn: "de",
  dik_Latn: "dik din",
  dyu_Latn: "dyu",
  dzo_Tibt: "dz",
  ell_Grek: "el",
  eng_Latn: "en",
  epo_Latn: "eo",
  est_Latn: "et",
  eus_Latn: "eu",
  ewe_Latn: "ee",
  fao_Latn: "fo",
  fij_Latn: "fj",
  fin_Latn: "fi",
  fon_Latn: "fon",
  fra_Latn: "fr",
  fur_Latn: "fur",
  fuv_Latn: "fuv ff",
  gaz_Latn: "om gaz",
  gla_Latn: "gd",
  gle_Latn: "ga",
  glg_Latn: "gl",
  grn_Latn: "gn",
  guj_Gujr: "gu",
  hat_Latn: "ht",
  hau_Latn: "ha",
  heb_Hebr: "he",
  hin_Deva: "hi",
  hne_Deva: "hne",
  hrv_Latn: "hr",
  hun_Latn: "hu",
  hye_Armn: "hy",
  ibo_Latn: "ig",
  ilo_Latn: "ilo",
  ind_Latn: "id",
  isl_Latn: "is",
  ita_Latn: "it",
  jav_Latn: "jv",
  jpn_Jpan: "ja",
  kab_Latn: "kab",
  kac_Latn: "kac",
  kam_Latn: "kam",
  kan_Knda: "kn",
  kas_Arab: "ks",
  kas_Deva: "ks",
  kat_Geor: "ka",
  kaz_Cyrl: "kk",
  kbp_Latn: "kbp",
  kea_Latn: "kea",
  khk_Cyrl: "mn khk",
  khm_Khmr: "km",
  kik_Latn: "ki",
  kin_Latn: "rw",
  kir_Cyrl: "ky",
  kmb_Latn: "kmb",
  kmr_Latn: "ku kmr",
  knc_Latn: "kr knc",
  knc_Arab: "kr knc",
  kon_Latn: "kg",
  kor_Hang: "ko",
  lao_Laoo: "lo",
  lij_Latn: "lij",
  lim_Latn: "li",
  lin_Latn: "ln",
  lit_Latn: "lt",
  lmo_Latn: "lmo",
  ltg_Latn: "ltg",
  ltz_Latn: "lb",
  lua_Latn: "lua",
  lug_Latn: "lg",
  luo_Latn: "luo",
  lus_Latn: "lus",
  lvs_Latn: "lv lvs",
  mag_Deva: "mag",
  mai_Deva: "mai",
  mal_Mlym: "ml",
  mar_Deva: "mr",
  min_Latn: "min",
  min_Arab: "min",
  mkd_Cyrl: "mk",
  mlt_Latn: "mt",
  mni_Beng: "mni",
  mos_Latn: "mos",
  mri_Latn: "mi",
  mya_Mymr: "my",
  nld_Latn: "nl",
  nno_Latn: "nn",
  nob_Latn: "nb no",
  npi_Deva: "ne npi",
  nso_Latn: "nso",
  nus_Latn: "nus",
  nya_Latn: "ny",
  oci_Latn: "oc",
  ory_Orya: "or ory",
  pag_Latn: "pag",
  pan_Guru: "pa",
  pap_Latn: "pap",
  pbt_Arab: "ps pbt",
  pes_Arab: "fa pes",
  prs_Arab: "prs fa-AF",
  plt_Latn: "mg plt",
  pol_Latn: "pl",
  por_Latn: "pt",
  quy_Latn: "qu quy",
  ron_Latn: "ro",
  run_Latn: "rn",
  rus_Cyrl: "ru",
  sag_Latn: "sg",
  san_Deva: "sa",
  sat_Olck: "sat",
  scn_Latn: "scn",
  shn_Mymr: "shn",
  sin_Sinh: "si",
  slk_Latn: "sk",
  slv_Latn: "sl",
  smo_Latn: "sm",
  sna_Latn: "sn",
  snd_Arab: "sd",
  som_Latn: "so",
  sot_Latn: "st",
  spa_Latn: "es",
  srd_Latn: "sc",
  srp_Cyrl: "sr",
  ssw_Latn: "ss",
  sun_Latn: "su",
  swe_Latn: "sv",
  swh_Latn: "sw swh",
  szl_Latn: "szl",
  tam_Taml: "ta",
  taq_Latn: "taq",
  taq_Tfng: "taq",
  tat_Cyrl: "tt",
  tel_Telu: "te",
  tgk_Cyrl: "tg",
  tgl_Latn: "tl fil",
  tha_Thai: "th",
  tir_Ethi: "ti",
  tpi_Latn: "tpi",
  tsn_Latn: "tn",
  tso_Latn: "ts",
  tuk_Latn: "tk",
  tum_Latn: "tum",
  tur_Latn: "tr",
  twi_Latn: "tw",
  tzm_Tfng: "tzm",
  uig_Arab: "ug",
  ukr_Cyrl: "uk",
  umb_Latn: "umb",
  urd_Arab: "ur",
  uzn_Latn: "uz uzn",
  vec_Latn: "vec",
  vie_Latn: "vi",
  war_Latn: "war",
  wol_Latn: "wo",
  xho_Latn: "xh",
  ydd_Hebr: "yi ydd",
  yor_Latn: "yo",
  yue_Hant: "yue",
  zho_Hans: "zh cmn",
  zho_Hant: "zh cmn",
  zsm_Latn: "ms zsm",
  zul_Latn: "zu",
};

/** "language-Script" → FLORES code, and "language" → its first-listed code. */
const BY_TAG = new Map<string, string>();
for (const [code, tags] of Object.entries(FLORES_TAGS)) {
  const script = code.slice(code.indexOf("_") + 1);
  for (const tag of tags.split(" ")) {
    const [language, region] = tag.split("-");
    if (region) {
      BY_TAG.set(`${language}-${script}-${region}`, code);
      continue;
    }
    BY_TAG.set(`${language}-${script}`, code);
    if (!BY_TAG.has(language)) BY_TAG.set(language, code);
  }
}

/** Every FLORES-200 code the matcher can resolve to. */
export const MATCHED_FLORES_CODES: readonly string[] = Object.keys(FLORES_TAGS);

/**
 * The FLORES-200 language a locale is written in, or null when there is
 * none. Region is ignored: "es-ES" and "es-MX" are both Spanish. A script
 * the locale names itself has to match ("pa-Arab" has no entry); a script
 * only inferred for it does not, so "ko" still finds Korean.
 */
export function floresCode(
  locale: string,
  table: WeightTable = SHIPPED_WEIGHTS,
): string | null {
  let written: Intl.Locale;
  let full: Intl.Locale;
  try {
    written = new Intl.Locale(locale);
    full = written.maximize();
  } catch {
    return null;
  }
  const exact = full.script
    ? ((full.region
        ? BY_TAG.get(`${full.language}-${full.script}-${full.region}`)
        : undefined) ?? BY_TAG.get(`${full.language}-${full.script}`))
    : undefined;
  const code =
    exact ?? (written.script ? undefined : BY_TAG.get(full.language));
  return code && table.languages[code] ? code : null;
}

/* -------------------------------- tokenizers -------------------------------- */

export type ProviderFamily = "anthropic" | "openai" | "other";

/**
 * The tokenizer a model's output is weighed with, or null for the average
 * of the measured ones. Order: the one the config names, the one a weights
 * file lists the model under, the family's usual one, then the average.
 */
export function chooseTokenizer(
  model: string,
  family: ProviderFamily,
  configured: string | undefined,
  table: WeightTable = SHIPPED_WEIGHTS,
): string | null {
  if (configured !== undefined) {
    if (!table.tokenizers.includes(configured)) {
      throw new Error(
        `translation.models: tokenizer "${configured}" has not been measured. Use one of: ${table.tokenizers.join(", ")}.`,
      );
    }
    return configured;
  }
  for (const name of table.tokenizers) {
    if (table.models[name]?.includes(model)) return name;
  }
  if (family === "anthropic" && table.tokenizers.includes(CLAUDE_TOKENIZER))
    return CLAUDE_TOKENIZER;
  if (family === "openai" && table.tokenizers.includes(OPENAI_TOKENIZER))
    return OPENAI_TOKENIZER;
  return null;
}

/** Tokens per character of a FLORES-200 language on a tokenizer (null: their average). */
function density(
  code: string,
  tokenizer: string | null,
  table: WeightTable,
): number {
  const row = table.languages[code];
  if (tokenizer !== null) return row[1 + table.tokenizers.indexOf(tokenizer)];
  let sum = 0;
  for (let i = 0; i < table.tokenizers.length; i++) sum += row[1 + i];
  return sum / table.tokenizers.length;
}

/** Tokens per character of a locale's language, or null when it has no weight. */
export function tokensPerChar(
  locale: string,
  tokenizer: string | null,
  table: WeightTable = SHIPPED_WEIGHTS,
): number | null {
  const code = floresCode(locale, table);
  return code ? density(code, tokenizer, table) : null;
}

/* ---------------------------------- weights ---------------------------------- */

/** How much of a locale a project has translated, in characters. */
export interface ProjectSample {
  sourceChars: number;
  targetChars: number;
}

/** Add up the messages of a manifest that a catalog already translates. */
export function sampleProject(
  manifest: Manifest,
  catalog: Catalog,
): ProjectSample {
  const sample: ProjectSample = { sourceChars: 0, targetChars: 0 };
  for (const [hash, entry] of Object.entries(manifest)) {
    const translated = catalog[hash];
    if (typeof translated !== "string" || !translated || !entry.message)
      continue;
    sample.sourceChars += entry.message.length;
    sample.targetChars += translated.length;
  }
  return sample;
}

export interface LanguageWeight {
  /** Output tokens for each character of source text. */
  tokensPerSourceChar: number;
  /** Tokens of the translation against tokens of the same text in the source language. */
  factor: number;
  /** How much of the length ratio came from the project's own catalog, 0 to 1. */
  projectShare: number;
}

/**
 * The weight of translating from one locale into another on a tokenizer,
 * or null when either language has no FLORES-200 entry.
 */
export function languageWeight(
  sourceLocale: string,
  targetLocale: string,
  tokenizer: string | null,
  project: ProjectSample | null = null,
  table: WeightTable = SHIPPED_WEIGHTS,
): LanguageWeight | null {
  const source = floresCode(sourceLocale, table);
  const target = floresCode(targetLocale, table);
  if (!source || !target) return null;

  const base = table.languages[target][0] / table.languages[source][0];
  let ratio = base;
  let projectShare = 0;
  if (project && project.sourceChars > 0 && project.targetChars > 0) {
    const own = project.targetChars / project.sourceChars;
    projectShare =
      project.sourceChars / (PROJECT_PARITY_CHARS + project.sourceChars);
    ratio = base * (1 - projectShare) + own * projectShare;
  }

  const targetDensity = density(target, tokenizer, table);
  const sourceDensity = density(source, tokenizer, table);
  return {
    tokensPerSourceChar: ratio * targetDensity,
    factor: (ratio * targetDensity) / sourceDensity,
    projectShare,
  };
}
