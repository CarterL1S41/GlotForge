import { describe, expect, it } from "vitest";
import { PSEUDO_LOCALE, pseudoize } from "../../src/runtime/pseudo";

/**
 * The pseudo-locale shows where a layout breaks when text grows, before
 * any real translation exists.
 */

const DOT = String.fromCodePoint(0xb7);
const lettersIn = (text: string) => text.replace(/[^a-zA-Z]/g, "").length;

describe("pseudoize", () => {
  it("is selected by the locale named pseudo", () => {
    expect(PSEUDO_LOCALE).toBe("pseudo");
  });

  it("changes every lowercase letter to an accented one", () => {
    for (const letter of "abcdefghijklmnopqrstuvwxyz") {
      const [first] = [...pseudoize(letter.repeat(3))];
      expect(first).not.toBe(letter);
    }
  });

  it("keeps the text the same length before the padding", () => {
    const out = [...pseudoize("Save your changes")];
    expect(out.slice(0, "Save your changes".length).join("")).not.toContain(
      DOT,
    );
    expect(out.length).toBe(
      "Save your changes".length +
        Math.round(lettersIn("Save your changes") * 0.4),
    );
  });

  it("pads by about forty percent of the letters", () => {
    const padding = (text: string) =>
      [...pseudoize(text)].filter((ch) => ch === DOT).length;
    expect(padding("abcdefghij")).toBe(4);
    expect(padding("Save")).toBe(2);
    expect(padding("Hi")).toBe(1);
    expect(padding("a")).toBe(0);
    expect(pseudoize("abcdefghij").endsWith(DOT.repeat(4))).toBe(true);
  });

  it("counts only letters toward the padding", () => {
    const padding = (text: string) =>
      [...pseudoize(text)].filter((ch) => ch === DOT).length;
    expect(padding("a b c d e")).toBe(2);
    expect(padding("12345 !?")).toBe(0);
  });

  it("leaves digits, punctuation, spaces and other scripts alone", () => {
    expect(pseudoize("123 !? #")).toBe("123 !? #");
    expect(pseudoize("")).toBe("");
    expect(pseudoize("保存")).toBe("保存");
  });

  it("keeps the capitals it has no accented form for", () => {
    expect(pseudoize("MQVX")).toBe("MQVX" + DOT.repeat(2));
  });

  it("gives the same result every time", () => {
    expect(pseudoize("Translations")).toBe(pseudoize("Translations"));
  });
});
