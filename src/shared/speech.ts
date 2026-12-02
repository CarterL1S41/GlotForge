/**
 * Text rules shared by the voice command (which decides what to synthesize
 * and what the aligner must place) and the runtime (which wraps rendered
 * text in word spans for highlighting). Both sides must tokenize the same
 * way or word N in the catalog is not word N on screen.
 */

import type { MessageNode } from "./message";

/**
 * A message can be spoken only when it is fixed text: no arguments, no
 * plural/select. Tags are fine — their words are spoken in place.
 */
export function unspeakableReason(nodes: MessageNode[]): string | null {
  for (const node of nodes) {
    if (node.type === "arg") return `placeholder {${node.name}}`;
    if (node.type === "plural" || node.type === "select") {
      return `${node.type} argument {${node.name}}`;
    }
    if (node.type === "tag") {
      const inner = unspeakableReason(node.children);
      if (inner) return inner;
    }
  }
  return null;
}

/** The spoken text of a static message: tags flattened, escapes resolved. */
export function plainTextOf(nodes: MessageNode[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") out += node.value;
    else if (node.type === "tag") out += plainTextOf(node.children);
  }
  return out;
}

type SegmenterCtor = new (
  locale: string,
  options: { granularity: "sentence" | "word" },
) => {
  segment(text: string): Iterable<{ segment: string; isWordLike?: boolean }>;
};

function segmenter(
  locale: string,
  granularity: "sentence" | "word",
): InstanceType<SegmenterCtor> | null {
  const ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (!ctor) return null;
  try {
    return new ctor(locale, { granularity });
  } catch {
    try {
      return new ctor("und", { granularity });
    } catch {
      return null;
    }
  }
}

/**
 * Titles that a name normally follows, in English, Spanish, Portuguese,
 * French, German and Italian, written without their full stop. A full stop
 * after one of these, then a capitalised name, looks like the end of a
 * sentence to the segmenter ("Contact Dr." / "Smith today."), which would
 * give the title a clip, and a sentence melody, of its own.
 */
export const SENTENCE_TITLES: readonly string[] = [
  "dr",
  "dra",
  "mr",
  "mrs",
  "ms",
  "mx",
  "prof",
  "profa",
  "st",
  "mt",
  "rev",
  "fr",
  "hr",
  "sr",
  "sra",
  "srta",
  "sig",
  "dott",
  "ing",
  "avv",
  "eng",
];

const DEFAULT_TITLES: ReadonlySet<string> = new Set(SENTENCE_TITLES);

/** A title as it is compared: lower case, without spaces or its full stop. */
export function normalizeTitle(title: string): string {
  const trimmed = title.trim();
  // Walk back over the full stops, so a long run of them costs one pass.
  let end = trimmed.length;
  while (end > 0 && trimmed[end - 1] === ".") end--;
  return trimmed.slice(0, end).toLowerCase();
}

/** True when a sentence ends in one of the titles and its full stop. */
function endsWithTitle(sentence: string, titles: ReadonlySet<string>): boolean {
  const match = /(\p{L}+)\.$/u.exec(sentence);
  return match !== null && titles.has(match[1].toLowerCase());
}

/**
 * Split spoken text into sentences, locale-aware (Japanese 。, Thai spacing,
 * abbreviations where ICU knows them). Each sentence becomes one clip. A
 * piece that ends in a title is joined to the one after it, so "Dr. Smith"
 * stays in one sentence. `titles` replaces the built-in list; an empty one
 * turns the joining off.
 */
export function splitSentences(
  text: string,
  locale: string,
  titles: Iterable<string> = DEFAULT_TITLES,
): string[] {
  const known =
    titles === DEFAULT_TITLES
      ? DEFAULT_TITLES
      : new Set([...titles].map(normalizeTitle).filter(Boolean));
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const seg = segmenter(locale, "sentence");
  const pieces: string[] = [];
  if (seg) {
    for (const { segment } of seg.segment(normalized)) {
      const sentence = segment.trim();
      if (sentence) pieces.push(sentence);
    }
  } else {
    for (const piece of normalized.split(/(?<=[.!?。！？])\s+/)) {
      const sentence = piece.trim();
      if (sentence) pieces.push(sentence);
    }
  }
  const parts: string[] = [];
  for (const piece of pieces) {
    const last = parts.length - 1;
    if (last >= 0 && known.size > 0 && endsWithTitle(parts[last], known)) {
      parts[last] = `${parts[last]} ${piece}`;
    } else {
      parts.push(piece);
    }
  }
  return parts;
}

export interface WordSpan {
  /** The word as written, punctuation attached ("training."). */
  text: string;
  /** Character offset of the word in the text it was split from. */
  start: number;
  end: number;
}

/**
 * Split text into spoken words with their character offsets. Whitespace is
 * the separator for scripts that use it; for scripts that do not (Chinese,
 * Japanese, Thai) ICU word segmentation decides. Punctuation stays glued to
 * the word it follows, so the span under a highlight reads naturally.
 */
export function splitWords(text: string, locale: string): WordSpan[] {
  const words: WordSpan[] = [];
  if (!text) return words;
  if (!needsSegmenter(text)) {
    const re = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      words.push({
        text: match[0],
        start: match.index,
        end: match.index + match[0].length,
      });
    }
    return words;
  }
  const seg = segmenter(locale, "word");
  if (!seg) {
    words.push({ text, start: 0, end: text.length });
    return words;
  }
  let offset = 0;
  for (const { segment, isWordLike } of seg.segment(text)) {
    const start = offset;
    offset += segment.length;
    if (isWordLike) {
      words.push({ text: segment, start, end: offset });
    } else if (words.length && segment.trim()) {
      // Trailing punctuation glues to the previous word.
      const last = words[words.length - 1];
      if (last.end === start) {
        last.text += segment;
        last.end = offset;
      }
    }
  }
  return words;
}

/** True when the text contains characters from a script written without spaces. */
function needsSegmenter(text: string): boolean {
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(
    text,
  );
}

/** Lowercase, strip punctuation and diacritics — the aligner's match key. */
export function normalizeWord(word: string): string {
  return word
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}
