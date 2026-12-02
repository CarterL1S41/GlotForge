import { fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../src/runtime/context";
import { pseudoize } from "../../src/runtime/pseudo";
import { Plural, Trans } from "../../src/runtime/trans";
import { hashMessage } from "../../src/shared/hash";
import { parseMessage } from "../../src/shared/message";
import { plainTextOf, splitSentences, splitWords } from "../../src/shared/speech";
import type { Catalog } from "../../src/shared/types";
import { resetBrowser } from "../helpers/browser";

/**
 * <Trans> and <Plural> are what an app's pages are made of. They look the
 * message up, then put the translated words back into the app's own
 * elements. With `highlight`, <Trans> also numbers every word so the
 * audio player can point at the one being spoken.
 */

afterEach(resetBrowser);

const LOCALES = ["en-US", "es-ES", "ru-RU", "ja-JP"];

/** Render inside a provider already holding a locale and its catalog. */
function renderIn(locale: string, catalog: Catalog | null, ui: ReactNode) {
  return render(
    <I18nProvider locales={LOCALES} initialLocale={locale} initialCatalog={catalog}>
      {ui}
    </I18nProvider>,
  );
}

describe("<Trans>", () => {
  it("renders the source text when there is no provider", () => {
    const { container } = render(<Trans>Save your changes</Trans>);
    expect(container.innerHTML).toBe("Save your changes");
  });

  it("renders the source text in the source locale", () => {
    const { container } = renderIn("en-US", null, <Trans>Save your changes</Trans>);
    expect(container.innerHTML).toBe("Save your changes");
  });

  it("renders the translation for the id the loader baked in", () => {
    const { container } = renderIn(
      "es-ES",
      { k1: "Hola <bold>{name}</bold>" },
      <Trans id="k1" message={"Hello <bold>{name}</bold>"} values={{ name: "Ana" }}>
        Hello <b>{"Ana"}</b>
      </Trans>,
    );
    expect(container.innerHTML).toBe("Hola <b>Ana</b>");
  });

  it("falls back to the source message when the catalog has no entry", () => {
    const { container } = renderIn(
      "es-ES",
      {},
      <Trans id="k1" message={"Hello <bold>{name}</bold>"} values={{ name: "Ana" }}>
        Hello <b>{"Ana"}</b>
      </Trans>,
    );
    expect(container.innerHTML).toBe("Hello <b>Ana</b>");
  });

  it("puts translated words back into the app's own elements, props and handlers intact", () => {
    // Cancel the navigation: only the handler firing matters here.
    const onClick = vi.fn((event: { preventDefault(): void }) => event.preventDefault());
    const { container } = renderIn(
      "es-ES",
      { k1: "Hoy, contacta con <link>nuestro equipo</link>." },
      <Trans id="k1" message={"Contact <link>our team</link> today."}>
        Contact{" "}
        <a href="/support" className="brand" onClick={onClick}>
          our team
        </a>{" "}
        today.
      </Trans>,
    );
    const link = container.querySelector("a");
    expect(container.textContent).toBe("Hoy, contacta con nuestro equipo.");
    expect(link?.getAttribute("href")).toBe("/support");
    expect(link?.className).toBe("brand");
    expect(link?.textContent).toBe("nuestro equipo");
    fireEvent.click(link as Element);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("lets the translation put the tags in another order", () => {
    const { container } = renderIn(
      "es-ES",
      { k1: "<bold>B2</bold> antes de <link>A2</link>" },
      <Trans id="k1" message={"<link>A</link> then <bold>B</bold>"}>
        <a href="/x">A</a> then <b>B</b>
      </Trans>,
    );
    expect(container.innerHTML).toBe('<b>B2</b> antes de <a href="/x">A2</a>');
  });

  it("numbers repeated elements the way the extractor does", () => {
    const { container } = renderIn(
      "es-ES",
      { k1: "<link2>dos</link2> y <link>uno</link>" },
      <Trans id="k1" message={"<link>one</link> and <link2>two</link2>"}>
        <a href="/1">one</a> and <a href="/2">two</a>
      </Trans>,
    );
    expect(container.innerHTML).toBe('<a href="/2">dos</a> y <a href="/1">uno</a>');
  });

  it("keeps the words of a tag the translation renamed, without the element", () => {
    const { container } = renderIn(
      "es-ES",
      { k1: "Contacta con <enlace>nuestro equipo</enlace>" },
      <Trans id="k1" message={"Contact <link>our team</link>"}>
        Contact <a href="/support">our team</a>
      </Trans>,
    );
    expect(container.innerHTML).toBe("Contacta con nuestro equipo");
  });

  it("keeps an element with no content", () => {
    const { container } = renderIn(
      "es-ES",
      { k1: "Arriba<br/>abajo" },
      <Trans id="k1" message={"Above<br/>below"}>
        Above
        <br />
        below
      </Trans>,
    );
    expect(container.innerHTML).toBe("Arriba<br>abajo");
  });

  it("falls back to the source when the translation does not parse", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { container } = renderIn(
      "es-ES",
      { k1: "Hola {name" },
      <Trans id="k1" message={"Hello {name}"} values={{ name: "Ana" }}>
        Hello {"Ana"}
      </Trans>,
    );
    expect(container.innerHTML).toBe("Hello Ana");
  });
});

describe("<Trans> without the loader", () => {
  it("hashes static text itself and finds the translation", () => {
    const { container } = renderIn(
      "es-ES",
      { [hashMessage("Save")]: "Guardar" },
      <Trans>Save</Trans>,
    );
    expect(container.innerHTML).toBe("Guardar");
  });

  it("builds the same message the extractor does for inline elements", () => {
    const { container } = renderIn(
      "es-ES",
      { [hashMessage("Read <bold>this</bold> first")]: "Lee <bold>esto</bold> primero" },
      <Trans>
        Read <b>this</b> first
      </Trans>,
    );
    expect(container.innerHTML).toBe("Lee <b>esto</b> primero");
  });

  it("builds the same message the extractor does for text written across lines", () => {
    const { container } = renderIn(
      "es-ES",
      { [hashMessage("Save your changes before leaving.")]: "Guarda los cambios antes de salir." },
      <Trans>
        Save your changes
        before leaving.
      </Trans>,
    );
    expect(container.innerHTML).toBe("Guarda los cambios antes de salir.");
  });

  it("uses the context in the hash", () => {
    const catalog = { [hashMessage("Post", "verb")]: "Publicar" };
    expect(renderIn("es-ES", catalog, <Trans context="verb">Post</Trans>).container.innerHTML).toBe(
      "Publicar",
    );
    resetBrowser();
    expect(renderIn("es-ES", catalog, <Trans>Post</Trans>).container.innerHTML).toBe("Post");
  });

  it("renders the source and warns once when the text holds a value it cannot name", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const count = 3;
    const first = renderIn("es-ES", {}, <Trans>Total: {count}</Trans>);
    expect(first.container.textContent).toBe("Total: 3");
    const second = renderIn("es-ES", {}, <Trans>Total: {count}</Trans>);
    expect(second.container.textContent).toBe("Total: 3");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("configure glotforge/loader");
  });
});

describe("<Plural>", () => {
  const MESSAGE = "{value, plural, =0 {No items} one {# item} other {# items}}";
  const items = (value: number) => (
    <Plural value={value} one="# item" other="# items" _0="No items" />
  );

  it("picks the branch for the count, with no provider and no loader", () => {
    expect(render(items(1)).container.innerHTML).toBe("1 item");
    resetBrowser();
    expect(render(items(5)).container.innerHTML).toBe("5 items");
    resetBrowser();
    expect(render(items(0)).container.innerHTML).toBe("No items");
    resetBrowser();
    expect(render(items(1234)).container.innerHTML).toBe("1,234 items");
  });

  it("finds its translation without the loader, in the language's own categories", () => {
    const catalog = {
      [hashMessage(MESSAGE)]: "{value, plural, =0 {Z} one {# A} few {# B} many {# C} other {# D}}",
    };
    const text = (value: number) => {
      const { container } = renderIn("ru-RU", catalog, items(value));
      const out = container.innerHTML;
      resetBrowser();
      return out;
    };
    expect(text(0)).toBe("Z");
    expect(text(1)).toBe("1 A");
    expect(text(3)).toBe("3 B");
    expect(text(5)).toBe("5 C");
    expect(text(21)).toBe("21 A");
  });

  it("builds the same message whatever order the props are written in", () => {
    const catalog = { [hashMessage(MESSAGE)]: "{value, plural, other {# cosas}}" };
    const { container } = renderIn(
      "es-ES",
      catalog,
      <Plural _0="No items" other="# items" value={2} one="# item" />,
    );
    expect(container.innerHTML).toBe("2 cosas");
  });

  it("uses the id and message the loader baked in", () => {
    const { container } = renderIn(
      "es-ES",
      { k1: "{value, plural, one {# cosa} other {# cosas}}" },
      <Plural id="k1" message={MESSAGE} value={1} one="# item" other="# items" _0="No items" />,
    );
    expect(container.innerHTML).toBe("1 cosa");
  });

  it("fills extra placeholders from values", () => {
    const { container } = render(<Plural value={2} other="# of {total}" values={{ total: 9 }} />);
    expect(container.innerHTML).toBe("2 of 9");
  });

  it("uses the context in the hash", () => {
    const catalog = {
      [hashMessage("{value, plural, other {# posts}}", "blog posts")]:
        "{value, plural, other {# entradas}}",
    };
    const { container } = renderIn(
      "es-ES",
      catalog,
      <Plural value={4} other="# posts" context="blog posts" />,
    );
    expect(container.innerHTML).toBe("4 entradas");
  });
});

describe("the pseudo-locale", () => {
  it("renders accented, padded source text and keeps the elements", () => {
    const { container } = renderIn(
      "pseudo",
      null,
      <Trans>
        Read <b>this</b>
      </Trans>,
    );
    expect(container.innerHTML).toBe(`${pseudoize("Read ")}<b>${pseudoize("this")}</b>`);
  });

  it("applies to <Plural> too", () => {
    const { container } = renderIn("pseudo", null, <Plural value={2} other="# items" />);
    expect(container.innerHTML).toBe(`2${pseudoize(" items")}`);
  });
});

describe("devtools markers", () => {
  it("are absent by default", () => {
    const { container } = renderIn("en-US", null, <Trans>Save</Trans>);
    expect(container.querySelector("[data-i18n-id]")).toBeNull();
  });

  it("wrap each chunk with its hash, message and context when devtools are on", () => {
    window.localStorage.setItem("glotforge:devtools", "on");
    const { container } = render(
      <I18nProvider locales={LOCALES} initialLocale="en-US" devtoolsAllowed>
        <Trans context="verb">Post</Trans>
        <Plural value={2} other="# items" />
      </I18nProvider>,
    );
    const chunks = Array.from(container.querySelectorAll("[data-i18n-id]"));
    expect(chunks).toHaveLength(2);
    expect(chunks[0].getAttribute("data-i18n-id")).toBe(hashMessage("Post", "verb"));
    expect(chunks[0].getAttribute("data-i18n-message")).toBe("Post");
    expect(chunks[0].getAttribute("data-i18n-context")).toBe("verb");
    expect(chunks[0].textContent).toBe("Post");
    expect(chunks[1].getAttribute("data-i18n-message")).toBe("{value, plural, other {# items}}");
  });

  it("stay off when the user turned them on but is not allowed", () => {
    window.localStorage.setItem("glotforge:devtools", "on");
    const { container } = renderIn("en-US", null, <Trans>Save</Trans>);
    expect(container.querySelector("[data-i18n-id]")).toBeNull();
  });
});

describe("word highlighting", () => {
  /** The words the voice command times for a message, in order. */
  function wordsTheCliTimes(message: string, locale: string): string[] {
    const spoken = plainTextOf(parseMessage(message));
    return splitSentences(spoken, locale).flatMap((sentence) =>
      splitWords(sentence, locale).map((word) => word.text),
    );
  }

  function wordSpans(container: HTMLElement) {
    return Array.from(container.querySelectorAll("[data-voice-word]"));
  }

  it("adds no spans unless highlight is given", () => {
    const { container } = render(<Trans>Welcome to the training.</Trans>);
    expect(wordSpans(container)).toHaveLength(0);
  });

  it("wraps every word in a numbered span and leaves the text unchanged", () => {
    const { container } = render(<Trans highlight={null}>Welcome to the training.</Trans>);
    const spans = wordSpans(container);
    expect(spans.map((span) => span.textContent)).toEqual(["Welcome", "to", "the", "training."]);
    expect(spans.map((span) => span.getAttribute("data-voice-word"))).toEqual(["0", "1", "2", "3"]);
    expect(container.textContent).toBe("Welcome to the training.");
    expect(container.querySelector("[data-voice-active]")).toBeNull();
  });

  it("marks only the word being spoken", () => {
    const { container } = render(<Trans highlight={2}>Welcome to the training.</Trans>);
    const active = Array.from(container.querySelectorAll("[data-voice-active]"));
    expect(active).toHaveLength(1);
    expect(active[0].getAttribute("data-voice-word")).toBe("2");
    expect(active[0].textContent).toBe("the");
  });

  it("keeps counting through inline elements", () => {
    const { container } = render(
      <Trans highlight={1}>
        Click <b>next</b> to begin.
      </Trans>,
    );
    expect(container.innerHTML).toBe(
      '<span data-voice-word="0">Click</span> ' +
        '<b><span data-voice-word="1" data-voice-active="">next</span></b> ' +
        '<span data-voice-word="2">to</span> <span data-voice-word="3">begin.</span>',
    );
  });

  it.each([
    ["one sentence", "Welcome to the training."],
    ["several sentences", "Welcome to the training. Click next to begin. Thank you!"],
    ["punctuation and quotes", 'Press "Save", then wait (briefly).'],
  ])("numbers the words of %s the way the voice command does", (_name, message) => {
    const { container } = render(
      <Trans message={message} highlight={null}>
        {message}
      </Trans>,
    );
    expect(wordSpans(container).map((span) => span.textContent)).toEqual(
      wordsTheCliTimes(message, "en-US"),
    );
  });

  it("numbers the words of a message with inline elements the way the voice command does", () => {
    const message = "Click <bold>next</bold> to begin. Then <link>read the guide</link> now.";
    const { container } = render(
      <Trans message={message} highlight={null}>
        Click <b>next</b> to begin. Then <a href="/guide">read the guide</a> now.
      </Trans>,
    );
    expect(wordSpans(container).map((span) => span.textContent)).toEqual(
      wordsTheCliTimes(message, "en-US"),
    );
  });

  it("counts punctuation right after an element as a word of its own, unlike the voice command", () => {
    // A known limit: a word has to sit inside one element. Here the full
    // stop follows the link, so the page sees "guide" and "." where the
    // audio has the single word "guide.", and every later word is one off.
    const message = "Read <link>the guide</link>. Then begin.";
    const { container } = render(
      <Trans message={message} highlight={null}>
        Read <a href="/guide">the guide</a>. Then begin.
      </Trans>,
    );
    expect(wordSpans(container).map((span) => span.textContent)).toEqual([
      "Read",
      "the",
      "guide",
      ".",
      "Then",
      "begin.",
    ]);
    expect(wordsTheCliTimes(message, "en-US")).toEqual(["Read", "the", "guide.", "Then", "begin."]);
  });

  it.each([
    ["Japanese", "ja-JP", "トレーニングへようこそ。次へをクリックしてください。"],
    ["Russian", "ru-RU", "Добро пожаловать. Нажмите «Далее», чтобы начать."],
  ])("numbers the words of a %s translation the way the voice command does", (_name, locale, translation) => {
    const { container } = renderIn(
      locale,
      { k1: translation },
      <Trans id="k1" message={"Welcome to the training. Click next to begin."} highlight={null}>
        Welcome to the training. Click next to begin.
      </Trans>,
    );
    const spans = wordSpans(container);
    expect(spans.map((span) => span.textContent)).toEqual(wordsTheCliTimes(translation, locale));
    expect(spans.map((span) => span.getAttribute("data-voice-word"))).toEqual(
      spans.map((_span, index) => String(index)),
    );
    expect(container.textContent).toBe(translation);
  });
});
