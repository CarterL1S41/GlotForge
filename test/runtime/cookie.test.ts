import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_COOKIE_NAME,
  dirForLocale,
  pickLocale,
  readLocaleCookie,
  writeLocaleCookie,
} from "../../src/runtime/cookie";

/**
 * The locale cookie is what lets the server render the right language on
 * the first paint. These helpers run on the server and in the browser.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readLocaleCookie", () => {
  it("finds the locale among other cookies", () => {
    expect(readLocaleCookie("glotforge_locale=es-ES")).toBe("es-ES");
    expect(readLocaleCookie("a=1; glotforge_locale=es-ES; b=2")).toBe("es-ES");
    expect(readLocaleCookie("a=1;glotforge_locale=fr-FR")).toBe("fr-FR");
  });

  it("uses the default cookie name unless given another", () => {
    expect(DEFAULT_COOKIE_NAME).toBe("glotforge_locale");
    expect(readLocaleCookie("lang=ja-JP; glotforge_locale=es-ES", "lang")).toBe(
      "ja-JP",
    );
  });

  it("returns nothing when the cookie is absent", () => {
    expect(readLocaleCookie("a=1; b=2")).toBeUndefined();
    expect(readLocaleCookie("")).toBeUndefined();
    expect(readLocaleCookie(null)).toBeUndefined();
    expect(readLocaleCookie(undefined)).toBeUndefined();
  });

  it("matches the whole cookie name, not the end of a longer one", () => {
    expect(readLocaleCookie("my_glotforge_locale=fr-FR")).toBeUndefined();
    expect(
      readLocaleCookie("my_glotforge_locale=fr-FR; glotforge_locale=es-ES"),
    ).toBe("es-ES");
  });

  it("decodes the value", () => {
    expect(readLocaleCookie("glotforge_locale=es%2DES")).toBe("es-ES");
  });

  it("returns nothing for a value that cannot be decoded", () => {
    expect(readLocaleCookie("glotforge_locale=%E0%A4%A")).toBeUndefined();
  });
});

describe("writeLocaleCookie", () => {
  it("does nothing where there is no document", () => {
    expect(() => writeLocaleCookie("es-ES")).not.toThrow();
  });

  it("writes a year-long, site-wide cookie", () => {
    const document = { cookie: "" };
    vi.stubGlobal("document", document);
    writeLocaleCookie("es-ES");
    expect(document.cookie).toBe(
      "glotforge_locale=es-ES; path=/; max-age=31536000; samesite=lax",
    );
    writeLocaleCookie("fr-FR", "lang");
    expect(document.cookie).toBe(
      "lang=fr-FR; path=/; max-age=31536000; samesite=lax",
    );
  });

  it("writes what readLocaleCookie reads back", () => {
    const document = { cookie: "" };
    vi.stubGlobal("document", document);
    writeLocaleCookie("zh-Hant-TW");
    expect(readLocaleCookie(document.cookie)).toBe("zh-Hant-TW");
  });
});

describe("pickLocale", () => {
  const supported = ["en-US", "es-ES", "pt-BR", "pt-PT", "id-ID"];

  it("takes an exact match", () => {
    expect(pickLocale("es-ES", supported, "en-US")).toBe("es-ES");
    expect(pickLocale("pt-PT", supported, "en-US")).toBe("pt-PT");
  });

  it("takes the same language in another region", () => {
    expect(pickLocale("es-MX", supported, "en-US")).toBe("es-ES");
    expect(pickLocale("id", supported, "en-US")).toBe("id-ID");
    expect(pickLocale("en-GB", supported, "es-ES")).toBe("en-US");
  });

  it("takes the first listed region when several share the language", () => {
    expect(pickLocale("pt", supported, "en-US")).toBe("pt-BR");
    expect(pickLocale("pt-AO", supported, "en-US")).toBe("pt-BR");
  });

  it("matches the language whatever the letter case", () => {
    expect(pickLocale("ES-mx", supported, "en-US")).toBe("es-ES");
    expect(pickLocale("es-es", supported, "en-US")).toBe("es-ES");
  });

  it("falls back to the default", () => {
    expect(pickLocale("ja-JP", supported, "en-US")).toBe("en-US");
    expect(pickLocale(undefined, supported, "en-US")).toBe("en-US");
    expect(pickLocale("", supported, "es-ES")).toBe("es-ES");
  });
});

describe("dirForLocale", () => {
  it.each([["ar-SA"], ["he-IL"], ["fa-IR"], ["ur-PK"], ["ar"], ["AR-EG"]])(
    "reads %s right to left",
    (locale) => {
      expect(dirForLocale(locale)).toBe("rtl");
    },
  );

  it.each([["en-US"], ["es-ES"], ["ja-JP"], ["am-ET"], ["pseudo"]])(
    "reads %s left to right",
    (locale) => {
      expect(dirForLocale(locale)).toBe("ltr");
    },
  );
});
