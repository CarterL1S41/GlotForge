import { describe, expect, it } from "vitest";
import {
  NameAllocator,
  PLURAL_ARG_NAME,
  PLURAL_BRANCH_PROPS,
  basePlaceholderName,
  baseTagName,
  decodeJsxEntities,
  normalizeJsxText,
  orderPluralSelectors,
  pluralPropToSelector,
} from "../../src/shared/canonical";

/**
 * Canonicalization decides what a message looks like before it is hashed.
 * The extractor, the loader and the runtime all run these rules, so a
 * change here changes hashes and breaks the link between a translated tag
 * and the element it came from.
 */

// Written by code point so the file never depends on how an editor shows them.
const NBSP = String.fromCodePoint(0xa0);
const RSQUO = String.fromCodePoint(0x2019);
const LDQUO = String.fromCodePoint(0x201c);
const RDQUO = String.fromCodePoint(0x201d);
const HELLIP = String.fromCodePoint(0x2026);
const MDASH = String.fromCodePoint(0x2014);
const COPY = String.fromCodePoint(0xa9);
const RARR = String.fromCodePoint(0x2192);
const GRIN = String.fromCodePoint(0x1f600);

describe("baseTagName", () => {
  it.each([
    ["a", "link"],
    ["b", "bold"],
    ["strong", "strong"],
    ["i", "italic"],
    ["em", "em"],
    ["u", "underline"],
    ["s", "strike"],
    ["del", "strike"],
    ["mark", "mark"],
    ["small", "small"],
    ["sup", "sup"],
    ["sub", "sub"],
    ["code", "code"],
    ["kbd", "kbd"],
    ["abbr", "abbr"],
    ["span", "span"],
    ["br", "br"],
    ["wbr", "wbr"],
  ])("maps <%s> to %s", (element, expected) => {
    expect(baseTagName(element)).toBe(expected);
  });

  it("keeps the name of an HTML element it has no mapping for", () => {
    expect(baseTagName("img")).toBe("img");
    expect(baseTagName("q")).toBe("q");
  });

  it("lowercases component names", () => {
    expect(baseTagName("Tooltip")).toBe("tooltip");
    expect(baseTagName("HelpLink")).toBe("helplink");
    expect(baseTagName("Icon2")).toBe("icon2");
  });

  it("uses the last part of a dotted name", () => {
    expect(baseTagName("UI.Tooltip")).toBe("tooltip");
    expect(baseTagName("Menu.Item.Label")).toBe("label");
    // The last part goes through the HTML map too.
    expect(baseTagName("motion.a")).toBe("link");
  });

  it("drops characters a tag name cannot hold", () => {
    expect(baseTagName("My_Component")).toBe("mycomponent");
    expect(baseTagName("$Styled")).toBe("styled");
  });

  it("falls back to component when nothing usable is left", () => {
    expect(baseTagName("$")).toBe("component");
    expect(baseTagName("_")).toBe("component");
  });
});

describe("NameAllocator", () => {
  it("keeps the first name and numbers the rest", () => {
    const names = new NameAllocator();
    expect(names.allocate("link")).toBe("link");
    expect(names.allocate("link")).toBe("link2");
    expect(names.allocate("link")).toBe("link3");
  });

  it("counts each name on its own", () => {
    const names = new NameAllocator();
    expect(names.allocate("link")).toBe("link");
    expect(names.allocate("bold")).toBe("bold");
    expect(names.allocate("link")).toBe("link2");
    expect(names.allocate("bold")).toBe("bold2");
  });

  it("starts over in a new allocator", () => {
    const first = new NameAllocator();
    first.allocate("link");
    first.allocate("link");
    expect(new NameAllocator().allocate("link")).toBe("link");
  });
});

describe("basePlaceholderName", () => {
  it.each([
    ["name", "name"],
    ["  name  ", "name"],
    ["$total", "$total"],
    ["user.firstName", "firstName"],
    ["items.length", "length"],
    ["this.props.title", "title"],
    ["user?.name", "name"],
    ["getTotal()", "getTotal"],
    ["format(date)", "format"],
  ])("names %s as %s", (expression, expected) => {
    expect(basePlaceholderName(expression)).toBe(expected);
  });

  it.each([
    ["a + b"],
    ["items[0]"],
    ["count * 2"],
    ["user.getName()"],
    ["42"],
    [""],
  ])("falls back to value for %s", (expression) => {
    expect(basePlaceholderName(expression)).toBe("value");
  });
});

describe("decodeJsxEntities", () => {
  it("decodes the named entities it knows", () => {
    expect(decodeJsxEntities("Tom &amp; Jerry")).toBe("Tom & Jerry");
    expect(decodeJsxEntities("&lt;b&gt;")).toBe("<b>");
    expect(decodeJsxEntities("&quot;hi&quot; &apos;there&apos;")).toBe(
      "\"hi\" 'there'",
    );
    expect(decodeJsxEntities("don&rsquo;t")).toBe(`don${RSQUO}t`);
    expect(decodeJsxEntities("&ldquo;quoted&rdquo;")).toBe(
      `${LDQUO}quoted${RDQUO}`,
    );
    expect(decodeJsxEntities("wait&hellip;")).toBe(`wait${HELLIP}`);
    expect(decodeJsxEntities("a&mdash;b")).toBe(`a${MDASH}b`);
    expect(decodeJsxEntities("&copy; 2026")).toBe(`${COPY} 2026`);
    expect(decodeJsxEntities("next &rarr;")).toBe(`next ${RARR}`);
    expect(decodeJsxEntities("10&nbsp;km")).toBe(`10${NBSP}km`);
  });

  it("decodes decimal and hex character references", () => {
    expect(decodeJsxEntities("&#65;")).toBe("A");
    expect(decodeJsxEntities("&#169;")).toBe(COPY);
    expect(decodeJsxEntities("&#xA9;")).toBe(COPY);
    expect(decodeJsxEntities("&#xa9;")).toBe(COPY);
    expect(decodeJsxEntities("&#x1F600;")).toBe(GRIN);
  });

  it("leaves what it does not recognise alone", () => {
    expect(decodeJsxEntities("&bogus;")).toBe("&bogus;");
    expect(decodeJsxEntities("AT&T")).toBe("AT&T");
    expect(decodeJsxEntities("a & b; c")).toBe("a & b; c");
    expect(decodeJsxEntities("&amp")).toBe("&amp");
    expect(decodeJsxEntities("no entities here")).toBe("no entities here");
  });

  it("decodes once, not repeatedly", () => {
    expect(decodeJsxEntities("&amp;lt;")).toBe("&lt;");
  });
});

describe("normalizeJsxText", () => {
  it("leaves single-line text as written, edge spaces included", () => {
    expect(normalizeJsxText("Hello world")).toBe("Hello world");
    expect(normalizeJsxText("Contact ")).toBe("Contact ");
    expect(normalizeJsxText(" before ")).toBe(" before ");
    expect(normalizeJsxText("   ")).toBe("   ");
  });

  it("joins indented lines with one space", () => {
    expect(normalizeJsxText("\n  Hello\n  world\n")).toBe("Hello world");
    expect(
      normalizeJsxText(
        "\n      Save your changes\n      before leaving.\n    ",
      ),
    ).toBe("Save your changes before leaving.");
  });

  it("handles Windows line endings the same way", () => {
    expect(normalizeJsxText("\r\n  Hello\r\n  world\r\n")).toBe("Hello world");
  });

  it("drops the line break after the last line of text", () => {
    expect(normalizeJsxText("Hello\n")).toBe("Hello");
    expect(normalizeJsxText("Hello\n    ")).toBe("Hello");
  });

  it("trims spaces around a line break", () => {
    expect(normalizeJsxText("Hello   \n   world")).toBe("Hello world");
  });

  it("skips blank lines in the middle", () => {
    expect(normalizeJsxText("one\n\n  two")).toBe("one two");
    expect(normalizeJsxText("one\n   \n  two\n")).toBe("one two");
  });

  it("turns tabs into spaces", () => {
    expect(normalizeJsxText("a\tb")).toBe("a b");
    expect(normalizeJsxText("\n\tHello\n\tworld\n")).toBe("Hello world");
  });

  it("returns nothing for whitespace that spans lines", () => {
    expect(normalizeJsxText("\n   \n")).toBe("");
    expect(normalizeJsxText("\n")).toBe("");
  });

  it("decodes entities after cleaning whitespace", () => {
    expect(normalizeJsxText("\n  don&rsquo;t\n  stop\n")).toBe(
      `don${RSQUO}t stop`,
    );
    // A non-breaking space written as an entity survives at a line end.
    expect(normalizeJsxText("Hello&nbsp;\n  world")).toBe(`Hello${NBSP} world`);
  });
});

describe("orderPluralSelectors", () => {
  it("puts exact matches first, then the categories", () => {
    expect(orderPluralSelectors(["other", "one", "=0"])).toEqual([
      "=0",
      "one",
      "other",
    ]);
    expect(orderPluralSelectors(["many", "=1", "one", "other", "=0"])).toEqual([
      "=0",
      "=1",
      "one",
      "many",
      "other",
    ]);
  });

  it("sorts exact matches by number, not as text", () => {
    expect(orderPluralSelectors(["=10", "=2", "=0"])).toEqual([
      "=0",
      "=2",
      "=10",
    ]);
  });

  it("keeps the categories in their fixed order", () => {
    expect(
      orderPluralSelectors(["other", "many", "few", "two", "one", "zero"]),
    ).toEqual(["zero", "one", "two", "few", "many", "other"]);
  });

  it("does not change the list it was given", () => {
    const given = ["other", "one"];
    orderPluralSelectors(given);
    expect(given).toEqual(["other", "one"]);
  });
});

describe("pluralPropToSelector", () => {
  it("passes the category props through", () => {
    for (const category of ["zero", "one", "two", "few", "many", "other"]) {
      expect(pluralPropToSelector(category)).toBe(category);
    }
  });

  it("turns _N props into exact matches", () => {
    expect(pluralPropToSelector("_0")).toBe("=0");
    expect(pluralPropToSelector("_1")).toBe("=1");
    expect(pluralPropToSelector("_12")).toBe("=12");
  });

  it("ignores every other prop", () => {
    for (const prop of [
      "value",
      "values",
      "context",
      "id",
      "message",
      "_",
      "_x",
      "_1a",
      "0",
    ]) {
      expect(pluralPropToSelector(prop)).toBeNull();
    }
  });
});

describe("plural constants", () => {
  it("names the branch props and the count argument", () => {
    expect(PLURAL_BRANCH_PROPS).toEqual([
      "zero",
      "one",
      "two",
      "few",
      "many",
      "other",
    ]);
    expect(PLURAL_ARG_NAME).toBe("value");
  });
});
