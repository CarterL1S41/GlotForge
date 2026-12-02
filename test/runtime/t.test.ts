import { afterEach, describe, expect, it, vi } from "vitest";
import { pseudoize } from "../../src/runtime/pseudo";
import type { RuntimeSnapshot } from "../../src/runtime/store";
import { createT, makeT, msg, t as globalT } from "../../src/runtime/t";
import { hashMessage } from "../../src/shared/hash";

/**
 * t is how strings outside JSX get translated: look the message up by its
 * hash, fall back to the source text when there is no translation, and
 * render placeholders, plurals and selects for the active locale.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

function quietWarnings() {
  return vi.spyOn(console, "warn").mockImplementation(() => undefined);
}

const ITEMS = "{count, plural, one {# item} other {# items}}";

describe("createT in the source locale", () => {
  const t = createT("en-US", null);

  it("returns the text as written", () => {
    expect(t("Save")).toBe("Save");
    expect(t`Save`).toBe("Save");
    expect(t({ message: "Save" })).toBe("Save");
  });

  it("takes the plain-string and template forms as literal text", () => {
    expect(t("Hello {name}", { values: { name: "Ana" } })).toBe("Hello {name}");
    expect(t("a < b")).toBe("a < b");
    expect(t`Use {braces}`).toBe("Use {braces}");
  });

  it("ignores a catalog, since nothing needs translating", () => {
    const withCatalog = createT("en-US", { [hashMessage("Save")]: "Guardar" });
    expect(withCatalog("Save")).toBe("Save");
  });
});

describe("createT in a translated locale", () => {
  const catalog = {
    [hashMessage("Save")]: "Guardar",
    [hashMessage("Post", "verb")]: "Publicar",
    [hashMessage("Post", "noun")]: "Entrada",
    [hashMessage("Hello {name}")]: "Hola {name}",
    custom: "Hola",
  };
  const t = createT("es-ES", catalog);

  it("looks the message up by its hash", () => {
    expect(t("Save")).toBe("Guardar");
    expect(t`Save`).toBe("Guardar");
    expect(t({ message: "Save" })).toBe("Guardar");
  });

  it("falls back to the source text when there is no translation", () => {
    expect(t("Cancel")).toBe("Cancel");
    expect(createT("es-ES", null)("Save")).toBe("Save");
    expect(createT("es-ES", {})("Save")).toBe("Save");
  });

  it("uses the context to pick the entry", () => {
    expect(t("Post", { context: "verb" })).toBe("Publicar");
    expect(t("Post", { context: "noun" })).toBe("Entrada");
    expect(t("Post")).toBe("Post");
    expect(t({ message: "Post", context: "verb" })).toBe("Publicar");
  });

  it("uses an id when one is given, without hashing", () => {
    expect(t({ id: "custom", message: "Hi" })).toBe("Hola");
    expect(t("Hi", { id: "custom" })).toBe("Hola");
  });

  it("fills placeholders in the translation", () => {
    expect(t({ message: "Hello {name}", values: { name: "Ana" } })).toBe(
      "Hola Ana",
    );
  });

  it("treats a locale as source only when it matches the third argument", () => {
    const frenchSource = createT(
      "fr-FR",
      { [hashMessage("Enregistrer")]: "wrong" },
      "fr-FR",
    );
    expect(frenchSource("Enregistrer")).toBe("Enregistrer");
    const toEnglish = createT(
      "en-US",
      { [hashMessage("Enregistrer")]: "Save" },
      "fr-FR",
    );
    expect(toEnglish("Enregistrer")).toBe("Save");
  });
});

describe("rendering", () => {
  const t = createT("en-US", null);

  it("fills placeholders, leaving a missing one empty", () => {
    expect(t({ message: "Hello {name}", values: { name: "Ana" } })).toBe(
      "Hello Ana",
    );
    expect(t({ message: "{count} left", values: { count: 3 } })).toBe("3 left");
    expect(t({ message: "Hello {name}" })).toBe("Hello ");
    expect(t({ message: "Hello {name}", values: { name: null } })).toBe(
      "Hello ",
    );
  });

  it("picks the plural branch for the count", () => {
    expect(t({ message: ITEMS, values: { count: 1 } })).toBe("1 item");
    expect(t({ message: ITEMS, values: { count: 2 } })).toBe("2 items");
    expect(t({ message: ITEMS, values: { count: 0 } })).toBe("0 items");
  });

  it("prefers an exact match over a category", () => {
    const message =
      "{count, plural, =0 {No items} =1 {Just one} one {# item} other {# items}}";
    expect(t({ message, values: { count: 0 } })).toBe("No items");
    expect(t({ message, values: { count: 1 } })).toBe("Just one");
    expect(t({ message, values: { count: 5 } })).toBe("5 items");
  });

  it("formats # for the locale", () => {
    expect(t({ message: ITEMS, values: { count: 1234 } })).toBe("1,234 items");
    const german = createT("de-DE", {
      [hashMessage(ITEMS)]: "{count, plural, other {# Artikel}}",
    });
    expect(german({ message: ITEMS, values: { count: 1234 } })).toBe(
      "1.234 Artikel",
    );
  });

  it("uses the plural categories of the translated language", () => {
    const russian = createT("ru-RU", {
      [hashMessage(ITEMS)]:
        "{count, plural, one {# A} few {# B} many {# C} other {# D}}",
    });
    const render = (count: number) =>
      russian({ message: ITEMS, values: { count } });
    expect(render(1)).toBe("1 A");
    expect(render(3)).toBe("3 B");
    expect(render(5)).toBe("5 C");
    expect(render(21)).toBe("21 A");
    expect(render(1.5)).toBe("1,5 D");
  });

  it("falls back to other when the translation lacks the category", () => {
    const indonesian = createT("id-ID", {
      [hashMessage(ITEMS)]: "{count, plural, other {# barang}}",
    });
    expect(indonesian({ message: ITEMS, values: { count: 1 } })).toBe(
      "1 barang",
    );
  });

  it("picks a select branch, with other as the fallback", () => {
    const message = "{role, select, admin {Admin} other {User}}";
    expect(t({ message, values: { role: "admin" } })).toBe("Admin");
    expect(t({ message, values: { role: "guest" } })).toBe("User");
    expect(t({ message })).toBe("User");
  });

  it("keeps the count for # inside a select nested in a plural", () => {
    const message =
      "{n, plural, other {{g, select, a {# left} other {# right}}}}";
    expect(t({ message, values: { n: 4, g: "a" } })).toBe("4 left");
    expect(t({ message, values: { n: 4, g: "b" } })).toBe("4 right");
  });

  it("keeps the words of tags and drops the tags", () => {
    expect(
      t({
        message: "Contact <link>our team</link> before <bold>Friday</bold>",
      }),
    ).toBe("Contact our team before Friday");
    expect(t({ message: "line<br/>break" })).toBe("linebreak");
  });

  it("resolves escapes", () => {
    expect(t({ message: "Price: \\{amount\\}" })).toBe("Price: {amount}");
  });
});

describe("messages that do not parse", () => {
  it("renders the source when the translation is broken", () => {
    const warn = quietWarnings();
    const t = createT("es-ES", { [hashMessage("Hello {name}")]: "Hola {name" });
    expect(t({ message: "Hello {name}", values: { name: "Ana" } })).toBe(
      "Hello Ana",
    );
    expect(warn).toHaveBeenCalled();
  });

  it("returns the raw text when the source itself is broken", () => {
    quietWarnings();
    const t = createT("en-US", null);
    expect(t({ message: "a < b" })).toBe("a < b");
  });
});

describe("templates without the loader", () => {
  it("returns the source text for an interpolated template, and warns once", () => {
    const warn = quietWarnings();
    const name = "Ana";
    const spanish = createT("es-ES", {
      [hashMessage("Welcome back, {name}")]: "Hola de nuevo",
    });
    expect(spanish`Welcome back, ${name}`).toBe("Welcome back, Ana");
    expect(spanish`Welcome back, ${name}`).toBe("Welcome back, Ana");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(
      "reached the runtime untransformed",
    );
  });

  it("writes a missing value as nothing", () => {
    quietWarnings();
    const t = createT("en-US", null);
    expect(t`Hello ${undefined}!`).toBe("Hello !");
  });
});

describe("makeT and the global t", () => {
  it("reads the locale on every call", () => {
    const catalog = { [hashMessage("Save")]: "Guardar" };
    let snapshot: RuntimeSnapshot = {
      locale: "en-US",
      sourceLocale: "en-US",
      catalog: null,
      pseudo: false,
    };
    const t = makeT(() => snapshot);
    expect(t("Save")).toBe("Save");
    snapshot = {
      locale: "es-ES",
      sourceLocale: "en-US",
      catalog,
      pseudo: false,
    };
    expect(t("Save")).toBe("Guardar");
  });

  it("returns the source text when no provider has set a locale", () => {
    expect(globalT("Save")).toBe("Save");
    expect(globalT({ message: ITEMS, values: { count: 2 } })).toBe("2 items");
  });
});

describe("the pseudo-locale", () => {
  const t = createT("pseudo", { [hashMessage("Save")]: "Guardar" });

  it("renders accented, padded source text and ignores the catalog", () => {
    expect(t("Save")).toBe(pseudoize("Save"));
    expect(t("Save")).not.toBe("Save");
    expect(t("Save")).not.toBe("Guardar");
  });

  it("leaves placeholder values as they are", () => {
    expect(t({ message: "Hi {name}", values: { name: "Ana" } })).toBe(
      `${pseudoize("Hi ")}Ana`,
    );
  });
});

describe("msg", () => {
  it("returns a descriptor without translating", () => {
    expect(msg("Admin")).toEqual({ message: "Admin" });
    expect(msg`Admin`).toEqual({ message: "Admin" });
    expect(msg("Admin", { context: "module name" })).toEqual({
      message: "Admin",
      context: "module name",
    });
    expect(msg("Read the passage aloud.", { voice: "step-1" })).toEqual({
      message: "Read the passage aloud.",
      voice: "step-1",
    });
  });

  it("escapes literal text the way t does", () => {
    expect(msg("a {b}").message).toBe("a \\{b\\}");
    expect(msg`a {b}`.message).toBe("a \\{b\\}");
  });

  it("passes a descriptor through untouched", () => {
    const descriptor = { id: "x1", message: "Hi" };
    expect(msg(descriptor)).toBe(descriptor);
  });

  it("is translated later by t, with the locale of that moment", () => {
    const label = msg("Post", { context: "verb" });
    const catalog = { [hashMessage("Post", "verb")]: "Publicar" };
    expect(createT("en-US", null)(label)).toBe("Post");
    expect(createT("es-ES", catalog)(label)).toBe("Publicar");
  });

  it("falls back to literal text for an interpolated template, and warns", () => {
    const warn = quietWarnings();
    const name = "Ana";
    expect(msg`Hi ${name}`).toEqual({ message: "Hi Ana" });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
