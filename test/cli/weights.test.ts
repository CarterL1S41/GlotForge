import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { providerFamily } from "../../src/cli/providers";
import {
  CLAUDE_TOKENIZER,
  MATCHED_FLORES_CODES,
  OPENAI_TOKENIZER,
  PROJECT_PARITY_CHARS,
  SHIPPED_WEIGHTS,
  chooseTokenizer,
  floresCode,
  languageWeight,
  sampleProject,
  tokensPerChar,
  type WeightTable,
} from "../../src/cli/weights";
import {
  LANGUAGE_WEIGHTS,
  TOKENIZERS,
  TOKENIZER_MODELS,
} from "../../src/cli/weights-data";
import type { Manifest, ResolvedConfig } from "../../src/shared/types";

/**
 * How the estimate weighs a target language. The arithmetic is checked on a
 * small made-up table, so the expected numbers can be worked out by hand;
 * the shipped table is checked for shape and against the files it was
 * generated from.
 */

const TABLE: WeightTable = {
  tokenizers: ["tok-a", "tok-b"],
  models: { "tok-a": ["model-a"], "tok-b": ["model-b"] },
  languages: {
    eng_Latn: [1000, 0.25, 0.5],
    spa_Latn: [1200, 0.5, 0.5],
    zho_Hans: [300, 1, 2],
  },
};

describe("matching a locale to a FLORES-200 language", () => {
  it("ignores the region", () => {
    for (const locale of ["es", "es-ES", "es-MX", "es-419"]) {
      expect(floresCode(locale)).toBe("spa_Latn");
    }
    expect(floresCode("en-US")).toBe("eng_Latn");
    expect(floresCode("pt-BR")).toBe("por_Latn");
    expect(floresCode("pt-PT")).toBe("por_Latn");
    expect(floresCode("fr-FR")).toBe("fra_Latn");
  });

  it("picks the script a locale implies", () => {
    expect(floresCode("zh-CN")).toBe("zho_Hans");
    expect(floresCode("zh")).toBe("zho_Hans");
    expect(floresCode("zh-TW")).toBe("zho_Hant");
    expect(floresCode("zh-Hant")).toBe("zho_Hant");
    expect(floresCode("sr")).toBe("srp_Cyrl");
    expect(floresCode("ar")).toBe("arb_Arab");
    expect(floresCode("ar-Latn")).toBe("arb_Latn");
  });

  it("finds a language whose inferred script goes by another name", () => {
    expect(floresCode("ko-KR")).toBe("kor_Hang");
    expect(floresCode("ja-JP")).toBe("jpn_Jpan");
  });

  it("knows the languages whose FLORES code is not their usual one", () => {
    expect(floresCode("sw-KE")).toBe("swh_Latn");
    expect(floresCode("ms-MY")).toBe("zsm_Latn");
    expect(floresCode("fa-IR")).toBe("pes_Arab");
    expect(floresCode("mn")).toBe("khk_Cyrl");
    expect(floresCode("nb-NO")).toBe("nob_Latn");
    expect(floresCode("ha-NG")).toBe("hau_Latn");
    expect(floresCode("yo-NG")).toBe("yor_Latn");
    expect(floresCode("am-ET")).toBe("amh_Ethi");
  });

  it("has no match for a script the language is not measured in", () => {
    expect(floresCode("pa-Arab")).toBeNull();
    expect(floresCode("es-Cyrl")).toBeNull();
  });

  it("has no match for a language FLORES-200 lacks, or for nonsense", () => {
    expect(floresCode("la-VA")).toBeNull();
    expect(floresCode("not a locale")).toBeNull();
    expect(floresCode("")).toBeNull();
  });

  it("only matches languages the table holds", () => {
    expect(floresCode("es-ES", TABLE)).toBe("spa_Latn");
    expect(floresCode("ko-KR", TABLE)).toBeNull();
  });

  it("covers every language in the shipped table, and no other", () => {
    expect([...MATCHED_FLORES_CODES].sort()).toEqual(
      Object.keys(LANGUAGE_WEIGHTS).sort(),
    );
  });
});

describe("choosing a tokenizer", () => {
  it("uses the one a weights file lists the model under", () => {
    expect(chooseTokenizer("claude-sonnet-5", "anthropic", undefined)).toBe(
      "claude-opus-5-5",
    );
    expect(chooseTokenizer("claude-opus-5-5", "anthropic", undefined)).toBe(
      "claude-opus-5-5",
    );
    expect(chooseTokenizer("claude-haiku-4-5", "anthropic", undefined)).toBe(
      "claude-haiku-4-5",
    );
    // Whichever provider entry the model is reached through.
    expect(chooseTokenizer("gemini-3.8-flash", "other", undefined)).toBe(
      "gemini-3.8-flash",
    );
  });

  it("gives an unlisted model its family's tokenizer", () => {
    expect(chooseTokenizer("claude-test-next", "anthropic", undefined)).toBe(
      CLAUDE_TOKENIZER,
    );
    expect(chooseTokenizer("gpt-test", "openai", undefined)).toBe(
      OPENAI_TOKENIZER,
    );
  });

  it("averages the measured tokenizers for anything else", () => {
    expect(chooseTokenizer("qwen-test", "other", undefined)).toBeNull();
  });

  it("lets the config name one, over everything else", () => {
    expect(chooseTokenizer("qwen-test", "other", "o200k_base")).toBe(
      "o200k_base",
    );
    expect(chooseTokenizer("claude-opus-5-5", "anthropic", "o200k_base")).toBe(
      "o200k_base",
    );
  });

  it("refuses a tokenizer that was never measured, and lists the ones that were", () => {
    expect(() => chooseTokenizer("qwen-test", "other", "made-up")).toThrow(
      'tokenizer "made-up" has not been measured. Use one of: ' +
        TOKENIZERS.join(", "),
    );
  });

  it("names family tokenizers that exist", () => {
    expect(TOKENIZERS).toContain(CLAUDE_TOKENIZER);
    expect(TOKENIZERS).toContain(OPENAI_TOKENIZER);
  });
});

describe("which family a provider belongs to", () => {
  const config = (providers: Record<string, unknown> = {}) =>
    ({ translation: { providers } }) as unknown as ResolvedConfig;

  it("knows the two built in", () => {
    expect(providerFamily("anthropic", config())).toBe("anthropic");
    expect(providerFamily("openai", config())).toBe("openai");
  });

  it("goes by where the requests are sent, not by the name", () => {
    expect(
      providerFamily(
        "openai",
        config({ openai: { baseUrl: "http://localhost:1234/v1" } }),
      ),
    ).toBe("other");
    expect(
      providerFamily(
        "mine",
        config({ mine: { baseUrl: "https://api.openai.com/v1" } }),
      ),
    ).toBe("openai");
    expect(
      providerFamily(
        "ollama",
        config({ ollama: { baseUrl: "http://localhost:11434/v1" } }),
      ),
    ).toBe("other");
  });
});

describe("the weight of a language pair", () => {
  it("is the length ratio times the target's tokens per character", () => {
    // Spanish runs 1200/1000 as long and costs 0.5 tokens a character.
    const weight = languageWeight("en-US", "es-ES", "tok-a", null, TABLE);
    expect(weight?.tokensPerSourceChar).toBeCloseTo(0.6, 10);
    // English costs 0.25 a character, so the same text is 2.4 times the tokens.
    expect(weight?.factor).toBeCloseTo(2.4, 10);
    expect(weight?.projectShare).toBe(0);
  });

  it("can make a shorter language cost more", () => {
    // Chinese is 0.3 of the length at four times the tokens per character.
    const weight = languageWeight("en-US", "zh-CN", "tok-a", null, TABLE);
    expect(weight?.tokensPerSourceChar).toBeCloseTo(0.3, 10);
    expect(weight?.factor).toBeCloseTo(1.2, 10);
  });

  it("works from a source that is not English", () => {
    const weight = languageWeight("es-ES", "en-US", "tok-a", null, TABLE);
    expect(weight?.tokensPerSourceChar).toBeCloseTo((1000 / 1200) * 0.25, 10);
    expect(weight?.factor).toBeCloseTo(1 / 2.4, 10);
  });

  it("is one for a language into itself", () => {
    const weight = languageWeight("en-US", "en-GB", "tok-b", null, TABLE);
    expect(weight?.factor).toBeCloseTo(1, 10);
    expect(weight?.tokensPerSourceChar).toBeCloseTo(0.5, 10);
  });

  it("averages the tokenizers when none is named", () => {
    // Spanish averages 0.5 a character, English 0.375.
    const weight = languageWeight("en-US", "es-ES", null, null, TABLE);
    expect(weight?.tokensPerSourceChar).toBeCloseTo(1.2 * 0.5, 10);
    expect(weight?.factor).toBeCloseTo((1.2 * 0.5) / 0.375, 10);
  });

  it("is null when either language has no weight", () => {
    expect(languageWeight("en-US", "ko-KR", "tok-a", null, TABLE)).toBeNull();
    expect(languageWeight("ko-KR", "en-US", "tok-a", null, TABLE)).toBeNull();
  });

  describe("with the project's own translations", () => {
    it("counts the project equally once it has translated the parity amount", () => {
      // The project's translations run the same length as its source.
      const sample = {
        sourceChars: PROJECT_PARITY_CHARS,
        targetChars: PROJECT_PARITY_CHARS,
      };
      const weight = languageWeight("en-US", "es-ES", "tok-a", sample, TABLE);
      expect(weight?.projectShare).toBeCloseTo(0.5, 10);
      // Halfway between the table's 1.2 and the project's 1.0.
      expect(weight?.tokensPerSourceChar).toBeCloseTo(1.1 * 0.5, 10);
    });

    it("leans on the table while the project is small, and on the project once it is large", () => {
      const small = languageWeight(
        "en-US",
        "es-ES",
        "tok-a",
        { sourceChars: 50, targetChars: 100 },
        TABLE,
      );
      expect(small?.projectShare).toBeCloseTo(
        50 / (PROJECT_PARITY_CHARS + 50),
        10,
      );
      expect(small?.tokensPerSourceChar).toBeCloseTo(0.6, 1);

      const large = languageWeight(
        "en-US",
        "es-ES",
        "tok-a",
        {
          sourceChars: PROJECT_PARITY_CHARS * 9,
          targetChars: PROJECT_PARITY_CHARS * 18,
        },
        TABLE,
      );
      expect(large?.projectShare).toBeCloseTo(0.9, 10);
      // Nine parts the project's 2.0, one part the table's 1.2.
      expect(large?.tokensPerSourceChar).toBeCloseTo(
        (0.9 * 2 + 0.1 * 1.2) * 0.5,
        10,
      );
    });

    it("ignores a project that has translated nothing", () => {
      const weight = languageWeight(
        "en-US",
        "es-ES",
        "tok-a",
        { sourceChars: 0, targetChars: 0 },
        TABLE,
      );
      expect(weight?.projectShare).toBe(0);
      expect(weight?.tokensPerSourceChar).toBeCloseTo(0.6, 10);
    });
  });
});

describe("tokens per character of a locale", () => {
  it("reads one tokenizer, or averages them", () => {
    expect(tokensPerChar("zh-CN", "tok-b", TABLE)).toBe(2);
    expect(tokensPerChar("zh-CN", null, TABLE)).toBeCloseTo(1.5, 10);
    expect(tokensPerChar("ko-KR", "tok-a", TABLE)).toBeNull();
  });
});

describe("sampling a project", () => {
  it("adds up only the messages the catalog translates", () => {
    const manifest: Manifest = {
      a: { message: "Save", origins: [] },
      b: { message: "Hello {name}", origins: [] },
      c: { message: "Cancel", origins: [] },
    };
    expect(
      sampleProject(manifest, { a: "Guardar", c: "", gone: "Sobra" }),
    ).toEqual({
      sourceChars: 4,
      targetChars: 7,
    });
    expect(sampleProject(manifest, {})).toEqual({
      sourceChars: 0,
      targetChars: 0,
    });
  });
});

describe("the shipped table", () => {
  it("has a length and one density per tokenizer for every language", () => {
    expect(TOKENIZERS.length).toBeGreaterThan(0);
    for (const [code, row] of Object.entries(LANGUAGE_WEIGHTS)) {
      expect(row, code).toHaveLength(1 + TOKENIZERS.length);
      for (const value of row) expect(value, code).toBeGreaterThan(0);
    }
    expect(SHIPPED_WEIGHTS.tokenizers).toBe(TOKENIZERS);
  });

  it("weighs the languages the way they were measured", () => {
    const claude = (target: string) =>
      languageWeight("en-US", target, CLAUDE_TOKENIZER)!.factor;
    // The same text is more tokens in each of these than in English.
    expect(claude("es-ES")).toBeGreaterThan(1.2);
    expect(claude("am-ET")).toBeGreaterThan(claude("es-ES"));
    // Chinese is far fewer characters and still not fewer tokens.
    expect(LANGUAGE_WEIGHTS.zho_Hans[0]).toBeLessThan(
      LANGUAGE_WEIGHTS.eng_Latn[0] / 2,
    );
    expect(claude("zh-CN")).toBeGreaterThan(1);
  });

  it("matches the weights files it was generated from", () => {
    const dir = path.join(process.cwd(), "benchmarks", "weights");
    const read = (name: string) =>
      JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    const lengths = read("lengths.json") as {
      languages: Record<string, { chars: number }>;
    };
    const files = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".json") && name !== "lengths.json")
      .sort()
      .map(read) as {
      tokenizer: string;
      models: string[];
      languages: Record<string, { chars: number; tokens: number }>;
    }[];

    expect(files.map((file) => file.tokenizer)).toEqual([...TOKENIZERS]);
    for (const file of files)
      expect(TOKENIZER_MODELS[file.tokenizer]).toEqual(file.models);
    expect(Object.keys(LANGUAGE_WEIGHTS).sort()).toEqual(
      Object.keys(lengths.languages).sort(),
    );
    for (const [code, row] of Object.entries(LANGUAGE_WEIGHTS)) {
      const expected = [
        lengths.languages[code].chars,
        ...files.map(({ languages }) =>
          Number((languages[code].tokens / languages[code].chars).toFixed(4)),
        ),
      ];
      expect(row, code).toEqual(expected);
    }
  });
});
