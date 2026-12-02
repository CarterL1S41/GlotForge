import { describe, expect, it } from "vitest";
import { parseMessage } from "../../src/shared/message";
import {
  normalizeWord,
  plainTextOf,
  splitSentences,
  splitWords,
  unspeakableReason,
} from "../../src/shared/speech";

/**
 * Word and sentence splitting is shared by the voice command and the
 * renderer. The command numbers the words it times; the renderer numbers
 * the words it wraps in spans. If the two ever count differently, the
 * highlight lands on the wrong word.
 */

const CHINESE = "欢迎参加培训。点击下一步开始。";
const JAPANESE = "トレーニングへようこそ。次へをクリックしてください。";
const THAI = "ยินดีต้อนรับสู่การฝึกอบรม คลิกถัดไปเพื่อเริ่มต้น";
const MIXED = "Next をクリックしてください。";

const texts = (text: string, locale: string): string[] =>
  splitWords(text, locale).map((word) => word.text);

describe("unspeakableReason", () => {
  it("allows fixed text, with or without tags", () => {
    expect(unspeakableReason(parseMessage("Welcome to the training."))).toBeNull();
    expect(unspeakableReason(parseMessage("Click <bold>next</bold> to begin."))).toBeNull();
    expect(unspeakableReason(parseMessage("line<br/>break"))).toBeNull();
    expect(unspeakableReason(parseMessage(""))).toBeNull();
  });

  it("names the placeholder that makes a message unspeakable", () => {
    expect(unspeakableReason(parseMessage("Hello {name}"))).toBe("placeholder {name}");
  });

  it("names a plural or select", () => {
    expect(unspeakableReason(parseMessage("{n, plural, one {# item} other {# items}}"))).toBe(
      "plural argument {n}",
    );
    expect(unspeakableReason(parseMessage("{g, select, other {x}}"))).toBe("select argument {g}");
  });

  it("looks inside tags", () => {
    expect(unspeakableReason(parseMessage("<bold>Hi {name}</bold>"))).toBe("placeholder {name}");
    expect(
      unspeakableReason(parseMessage("<link><bold>{n, plural, other {#}}</bold></link>")),
    ).toBe("plural argument {n}");
  });

  it("reports the first problem it meets", () => {
    expect(unspeakableReason(parseMessage("{a} and {n, plural, other {x}}"))).toBe(
      "placeholder {a}",
    );
  });
});

describe("plainTextOf", () => {
  it("returns plain text unchanged", () => {
    expect(plainTextOf(parseMessage("Welcome to the training."))).toBe("Welcome to the training.");
    expect(plainTextOf(parseMessage(""))).toBe("");
  });

  it("keeps the words inside tags and drops the tags", () => {
    expect(plainTextOf(parseMessage("Click <bold>next</bold> to begin."))).toBe(
      "Click next to begin.",
    );
    expect(plainTextOf(parseMessage("<link>very <bold>important</bold></link> news"))).toBe(
      "very important news",
    );
  });

  it("adds nothing for an empty tag", () => {
    expect(plainTextOf(parseMessage("line<br/>break"))).toBe("linebreak");
  });

  it("resolves escapes to the characters they stand for", () => {
    expect(plainTextOf(parseMessage("Price: \\{amount\\}"))).toBe("Price: {amount}");
    expect(plainTextOf(parseMessage("a \\< b"))).toBe("a < b");
  });
});

describe("splitSentences", () => {
  it("splits simple sentences", () => {
    expect(splitSentences("Welcome to the training. Click next to begin.", "en-US")).toEqual([
      "Welcome to the training.",
      "Click next to begin.",
    ]);
    expect(splitSentences("Really? Yes! Done.", "en-US")).toEqual(["Really?", "Yes!", "Done."]);
  });

  it("keeps a single sentence whole, with or without a final period", () => {
    expect(splitSentences("Thank you.", "en-US")).toEqual(["Thank you."]);
    expect(splitSentences("Thank you", "en-US")).toEqual(["Thank you"]);
  });

  it("collapses whitespace and line breaks first", () => {
    expect(splitSentences("  Hello   world.  \n Next   one.  ", "en-US")).toEqual([
      "Hello world.",
      "Next one.",
    ]);
  });

  it("returns nothing for empty text", () => {
    expect(splitSentences("", "en-US")).toEqual([]);
    expect(splitSentences("   \n  ", "en-US")).toEqual([]);
  });

  it("still splits when the locale tag is not a valid one", () => {
    expect(splitSentences("One. Two.", "not a locale!")).toEqual(["One.", "Two."]);
  });

  it("loses no text", () => {
    for (const [sample, locale] of [
      ["Welcome to the training. Click next to begin. Thank you!", "en-US"],
      [CHINESE, "zh-CN"],
      [JAPANESE, "ja-JP"],
      [THAI, "th-TH"],
    ]) {
      const joined = splitSentences(sample, locale).join("").replace(/\s+/g, "");
      expect(joined).toBe(sample.replace(/\s+/g, ""));
    }
  });
});

describe("splitWords in languages that separate words with spaces", () => {
  it("returns each word with its position", () => {
    expect(splitWords("Welcome to the training.", "en-US")).toEqual([
      { text: "Welcome", start: 0, end: 7 },
      { text: "to", start: 8, end: 10 },
      { text: "the", start: 11, end: 14 },
      { text: "training.", start: 15, end: 24 },
    ]);
  });

  it("skips repeated spaces and line breaks", () => {
    expect(splitWords("  two   spaces\nhere ", "en-US")).toEqual([
      { text: "two", start: 2, end: 5 },
      { text: "spaces", start: 8, end: 14 },
      { text: "here", start: 15, end: 19 },
    ]);
  });

  it("keeps punctuation with its word", () => {
    expect(texts('"well-known" (really), yes!', "en-US")).toEqual([
      '"well-known"',
      "(really),",
      "yes!",
    ]);
    expect(texts("¿Cómo estás?", "es-ES")).toEqual(["¿Cómo", "estás?"]);
  });

  it("splits other scripts that use spaces the same way", () => {
    expect(texts("Сохранить изменения.", "ru-RU")).toEqual(["Сохранить", "изменения."]);
    expect(texts("점심시간대는 붐빕니다.", "ko-KR")).toEqual(["점심시간대는", "붐빕니다."]);
  });

  it("returns nothing for empty text", () => {
    expect(splitWords("", "en-US")).toEqual([]);
    expect(splitWords("   ", "en-US")).toEqual([]);
  });
});

describe("splitWords in scripts written without spaces", () => {
  it.each([
    ["Chinese", CHINESE, "zh-CN"],
    ["Japanese", JAPANESE, "ja-JP"],
    ["Thai", THAI, "th-TH"],
    ["Latin mixed with Japanese", MIXED, "ja-JP"],
  ])("splits %s into ordered words that lose nothing", (_name, sample, locale) => {
    const words = splitWords(sample, locale);

    // More words than a split on spaces alone would give.
    expect(words.length).toBeGreaterThan(sample.split(/\s+/).length);

    let previousEnd = 0;
    for (const word of words) {
      // Each word's position points at its own text.
      expect(sample.slice(word.start, word.end)).toBe(word.text);
      // In order, never overlapping, never empty.
      expect(word.start).toBeGreaterThanOrEqual(previousEnd);
      expect(word.end).toBeGreaterThan(word.start);
      // Punctuation never stands as a word by itself.
      expect(word.text).toMatch(/[\p{L}\p{N}]/u);
      previousEnd = word.end;
    }

    // Everything but the spaces is in some word.
    expect(words.map((word) => word.text).join("")).toBe(sample.replace(/\s+/g, ""));
  });

  it("attaches closing punctuation to the word before it", () => {
    for (const [sample, locale] of [
      [CHINESE, "zh-CN"],
      [JAPANESE, "ja-JP"],
    ]) {
      const words = texts(sample, locale);
      expect(words[words.length - 1].endsWith("。")).toBe(true);
    }
  });
});

describe("splitting without the engine's segmenter", () => {
  /** Run with Intl.Segmenter missing, as on an engine that lacks it. */
  function withoutSegmenter<T>(run: () => T): T {
    const intl = Intl as unknown as { Segmenter?: unknown };
    const original = intl.Segmenter;
    intl.Segmenter = undefined;
    try {
      return run();
    } finally {
      intl.Segmenter = original;
    }
  }

  it("splits sentences on end punctuation", () => {
    expect(
      withoutSegmenter(() => splitSentences("Hello world. Next one! Last?", "en-US")),
    ).toEqual(["Hello world.", "Next one!", "Last?"]);
  });

  it("still splits spaced languages into words", () => {
    expect(withoutSegmenter(() => texts("Welcome to the training.", "en-US"))).toEqual([
      "Welcome",
      "to",
      "the",
      "training.",
    ]);
  });

  it("treats unspaced text as one word", () => {
    expect(withoutSegmenter(() => splitWords(CHINESE, "zh-CN"))).toEqual([
      { text: CHINESE, start: 0, end: CHINESE.length },
    ]);
  });
});

describe("normalizeWord", () => {
  it.each([
    ["Training.", "training"],
    ["WELCOME", "welcome"],
    ["Café,", "cafe"],
    ["¿Cómo", "como"],
    ["don't", "dont"],
    ["well-known", "wellknown"],
    ["2026!", "2026"],
    ["保存。", "保存"],
    ["Сохранить", "сохранить"],
    ["...", ""],
    ["", ""],
  ])("turns %s into %s", (word, expected) => {
    expect(normalizeWord(word)).toBe(expected);
  });

  it("gives the same key with or without punctuation", () => {
    expect(normalizeWord("점심.")).toBe(normalizeWord("점심"));
    expect(normalizeWord("(Hello!)")).toBe(normalizeWord("hello"));
  });
});

/**
 * The samples below are split by the JavaScript engine's own language
 * data, not by GlotForge. If one of these fails and nothing in
 * src/shared/speech.ts changed, the engine's word or sentence boundaries
 * changed. Audio generated before that may now highlight differently in
 * these languages, so check a clip before accepting the new values.
 */
describe("engine boundaries (a failure means the engine's language data changed)", () => {
  it("Chinese word boundaries are what they were", () => {
    expect(texts(CHINESE, "zh-CN")).toMatchInlineSnapshot(`
      [
        "欢迎",
        "参加",
        "培训。",
        "点",
        "击",
        "下一步",
        "开始。",
      ]
    `);
  });

  it("Japanese word boundaries are what they were", () => {
    expect(texts(JAPANESE, "ja-JP")).toMatchInlineSnapshot(`
      [
        "トレーニング",
        "へ",
        "ようこそ。",
        "次",
        "へ",
        "を",
        "クリック",
        "し",
        "て",
        "くだ",
        "さい。",
      ]
    `);
  });

  it("Thai word boundaries are what they were", () => {
    expect(texts(THAI, "th-TH")).toMatchInlineSnapshot(`
      [
        "ยินดี",
        "ต้อนรับ",
        "สู่",
        "การ",
        "ฝึก",
        "อบรม",
        "คลิก",
        "ถัด",
        "ไป",
        "เพื่อ",
        "เริ่ม",
        "ต้น",
      ]
    `);
  });

  it("Japanese sentence boundaries are what they were", () => {
    expect(splitSentences(JAPANESE, "ja-JP")).toMatchInlineSnapshot(`
      [
        "トレーニングへようこそ。",
        "次へをクリックしてください。",
      ]
    `);
  });

  it("sentence boundaries around an abbreviation are what they were", () => {
    expect(
      splitSentences("Dr. Smith arrived at 3 p.m. He sat down. See p. 4 for more.", "en-US"),
    ).toMatchInlineSnapshot(`
      [
        "Dr.",
        "Smith arrived at 3 p.m.",
        "He sat down.",
        "See p. 4 for more.",
      ]
    `);
  });
});
