import { describe, expect, it } from "vitest";
import {
  MessageSyntaxError,
  escapeText,
  parseMessage,
  serializeMessage,
  shapeOf,
  validateTranslation,
  type MessageNode,
} from "../../src/shared/message";

/**
 * The message grammar is what every catalog entry is written in. The
 * extractor produces it, translators answer in it, and the runtime parses
 * it on every render, so what parses and how it serializes must stay put.
 */

const text = (value: string): MessageNode => ({ type: "text", value });
const arg = (name: string): MessageNode => ({ type: "arg", name });
const pound: MessageNode = { type: "pound" };
const tag = (name: string, ...children: MessageNode[]): MessageNode => ({
  type: "tag",
  name,
  children,
});
const branches = (
  type: "plural" | "select",
  name: string,
  options: Record<string, MessageNode[]>,
): MessageNode => ({
  type,
  name,
  options: Object.entries(options).map(([selector, value]) => ({
    selector,
    value,
  })),
});

/** The error parseMessage throws for a message, or a failure if it parsed. */
function syntaxError(message: string): MessageSyntaxError {
  try {
    parseMessage(message);
  } catch (err) {
    expect(err).toBeInstanceOf(MessageSyntaxError);
    return err as MessageSyntaxError;
  }
  throw new Error(`expected "${message}" not to parse`);
}

describe("parseMessage", () => {
  it("parses plain text", () => {
    expect(parseMessage("Hello world")).toEqual([text("Hello world")]);
    expect(parseMessage("")).toEqual([]);
  });

  it("parses arguments", () => {
    expect(parseMessage("Hello {name}")).toEqual([text("Hello "), arg("name")]);
    expect(parseMessage("{ name }")).toEqual([arg("name")]);
    expect(parseMessage("{0} of {1}")).toEqual([
      arg("0"),
      text(" of "),
      arg("1"),
    ]);
  });

  it("parses tags", () => {
    expect(parseMessage("Contact <link>our team</link> today.")).toEqual([
      text("Contact "),
      tag("link", text("our team")),
      text(" today."),
    ]);
    expect(parseMessage("line<br/>break")).toEqual([
      text("line"),
      tag("br"),
      text("break"),
    ]);
    expect(parseMessage("line<br />break")).toEqual([
      text("line"),
      tag("br"),
      text("break"),
    ]);
  });

  it("parses nested tags", () => {
    expect(
      parseMessage("<bold>very <italic>important</italic></bold>"),
    ).toEqual([tag("bold", text("very "), tag("italic", text("important")))]);
  });

  it("parses a plural, with # as the number", () => {
    expect(
      parseMessage("{count, plural, one {# item} other {# items}}"),
    ).toEqual([
      branches("plural", "count", {
        one: [pound, text(" item")],
        other: [pound, text(" items")],
      }),
    ]);
  });

  it("parses exact plural matches", () => {
    expect(
      parseMessage("{n, plural, =0 {None} one {One} other {Many}}"),
    ).toEqual([
      branches("plural", "n", {
        "=0": [text("None")],
        one: [text("One")],
        other: [text("Many")],
      }),
    ]);
  });

  it("parses a select", () => {
    expect(parseMessage("{role, select, admin {Admin} other {User}}")).toEqual([
      branches("select", "role", {
        admin: [text("Admin")],
        other: [text("User")],
      }),
    ]);
  });

  it("parses arguments and tags inside a branch", () => {
    expect(parseMessage("{n, plural, other {{name} has # items}}")).toEqual([
      branches("plural", "n", {
        other: [arg("name"), text(" has "), pound, text(" items")],
      }),
    ]);
    expect(parseMessage("{n, plural, other {<bold>#</bold> items}}")).toEqual([
      branches("plural", "n", {
        other: [tag("bold", pound), text(" items")],
      }),
    ]);
  });

  it("parses a plural inside a select", () => {
    expect(
      parseMessage(
        "{g, select, female {{n, plural, one {# day} other {# days}}} other {none}}",
      ),
    ).toEqual([
      branches("select", "g", {
        female: [
          branches("plural", "n", {
            one: [pound, text(" day")],
            other: [pound, text(" days")],
          }),
        ],
        other: [text("none")],
      }),
    ]);
  });

  it("keeps # as the number in a select inside a plural", () => {
    expect(
      parseMessage("{n, plural, other {{g, select, other {# left}}}}"),
    ).toEqual([
      branches("plural", "n", {
        other: [branches("select", "g", { other: [pound, text(" left")] })],
      }),
    ]);
  });

  it("reads # as text outside a plural", () => {
    expect(parseMessage("Issue #42")).toEqual([text("Issue #42")]);
    expect(parseMessage("{g, select, other {#1}}")).toEqual([
      branches("select", "g", { other: [text("#1")] }),
    ]);
  });

  it("reads a bare } outside a branch as text", () => {
    expect(parseMessage("a } b")).toEqual([text("a } b")]);
  });

  it("reads escaped characters as text", () => {
    expect(parseMessage("\\{name\\}")).toEqual([text("{name}")]);
    expect(parseMessage("a \\< b")).toEqual([text("a < b")]);
    expect(parseMessage("C:\\\\dir")).toEqual([text("C:\\dir")]);
    expect(parseMessage("\\x")).toEqual([text("x")]);
    expect(parseMessage("{n, plural, other {\\# of #}}")).toEqual([
      branches("plural", "n", { other: [text("# of "), pound] }),
    ]);
  });
});

describe("parseMessage errors", () => {
  it("throws a MessageSyntaxError that says where", () => {
    const err = syntaxError("abc\\");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("MessageSyntaxError");
    expect(err.position).toBe(3);
    expect(err.message).toBe("Dangling escape (at position 3)");
  });

  it.each([
    ["a < b", "Malformed tag", 2],
    ["</bold>", "Unexpected closing tag </bold>", 0],
    ["</bold", "Unterminated closing tag", 0],
    ["<bold>x</italic>", "Expected </bold> but found </italic>", 7],
    ["<bold>x", "Missing </bold>", 7],
    ["{}", "Expected argument name after '{'", 0],
    ["{name", "Expected '}' or ',' in argument", 5],
    ["{first name}", "Expected '}' or ',' in argument", 7],
    ["{n, number}", "Expected 'plural' or 'select' after argument name", 3],
    ["{n, plural, lots {x} other {y}}", "Unknown plural category 'lots'", 12],
    ["{n, plural, one {x}}", "A plural must include 'other'", 0],
    ["{g, select, a {x}}", "A select must include 'other'", 0],
    ["{n, plural, }", "Empty plural", 0],
    ["{n, plural, other {x}", "Unterminated plural", 21],
    ["{n, plural, other {x", "Unterminated plural branch 'other'", 20],
  ])("rejects %s", (message, problem, position) => {
    const err = syntaxError(message);
    expect(err.message).toBe(`${problem} (at position ${position})`);
    expect(err.position).toBe(position);
  });

  it("rejects a tag left open at the end of a branch", () => {
    expect(() => parseMessage("{n, plural, other {<bold>x}}")).toThrow(
      /Missing <\/bold>/,
    );
  });
});

describe("escapeText", () => {
  it("escapes the characters the grammar gives meaning to", () => {
    expect(escapeText("{")).toBe("\\{");
    expect(escapeText("}")).toBe("\\}");
    expect(escapeText("<")).toBe("\\<");
    expect(escapeText("\\")).toBe("\\\\");
    expect(escapeText("{name} <b> a\\b")).toBe("\\{name\\} \\<b> a\\\\b");
  });

  it("leaves everything else alone", () => {
    expect(escapeText("Save 50% > now # 1")).toBe("Save 50% > now # 1");
    expect(escapeText("")).toBe("");
  });

  it.each([
    ["{name}"],
    ["a < b"],
    ["</b>"],
    ["}{"],
    ["C:\\dir\\"],
    ["\\{"],
    ["# of items"],
    ["{n, plural, other {x}}"],
    ["plain"],
  ])("makes %s parse back as that exact text", (literal) => {
    expect(parseMessage(escapeText(literal))).toEqual([text(literal)]);
  });
});

describe("serializeMessage", () => {
  it.each([
    [""],
    ["Hello world"],
    ["Hello {name}"],
    ["{0} of {1}"],
    ["Contact <link>our team</link> before <bold>Friday</bold>"],
    ["line<br/>break"],
    ["<bold>very <italic>important</italic></bold>"],
    ["{value, plural, =0 {No items} one {# item} other {# items}}"],
    ["{role, select, admin {Admin} other {User}}"],
    ["{n, plural, other {<bold>#</bold> items}}"],
    ["{n, plural, other {{name} has # items}}"],
    [
      "{g, select, female {{n, plural, one {# day} other {# days}}} other {none}}",
    ],
    ["{n, plural, other {{g, select, other {# left}}}}"],
    ["Price: \\{amount\\}"],
    ["a \\< b"],
    ["C:\\\\dir"],
    ["{n, plural, other {\\# of #}}"],
  ])("writes %s back exactly as it was", (message) => {
    expect(serializeMessage(parseMessage(message))).toBe(message);
  });

  it.each([
    ["a } b", "a \\} b"],
    ["{ name }", "{name}"],
    ["line<br />break", "line<br/>break"],
    ["<bold></bold>", "<bold/>"],
    ["{n,plural,one{#}other{#s}}", "{n, plural, one {#} other {#s}}"],
  ])("normalizes %s to %s without changing its meaning", (loose, canonical) => {
    const parsed = parseMessage(loose);
    expect(serializeMessage(parsed)).toBe(canonical);
    expect(parseMessage(canonical)).toEqual(parsed);
  });

  it("escapes a literal # inside a plural branch", () => {
    const nodes = [branches("plural", "n", { other: [text("# of "), pound] })];
    expect(serializeMessage(nodes)).toBe("{n, plural, other {\\# of #}}");
    expect(parseMessage(serializeMessage(nodes))).toEqual(nodes);
  });

  it("escapes a backslash before a # inside a plural branch", () => {
    // The text is a backslash followed by a hash. Both need escaping, and
    // the backslash must be escaped once, not twice.
    const nodes = [branches("plural", "n", { other: [text("\\#")] })];
    expect(serializeMessage(nodes)).toBe("{n, plural, other {\\\\\\#}}");
    expect(parseMessage(serializeMessage(nodes))).toEqual(nodes);
  });

  it("escapes braces inside a branch", () => {
    const nodes = [branches("select", "g", { other: [text("{x}")] })];
    expect(serializeMessage(nodes)).toBe("{g, select, other {\\{x\\}}}");
    expect(parseMessage(serializeMessage(nodes))).toEqual(nodes);
  });

  it("leaves # alone outside a plural", () => {
    expect(serializeMessage([text("#1")])).toBe("#1");
    expect(
      serializeMessage([branches("select", "g", { other: [text("#1")] })]),
    ).toBe("{g, select, other {#1}}");
  });
});

describe("shapeOf", () => {
  it("lists arguments, tags and plural/select names, sorted and without repeats", () => {
    expect(shapeOf(parseMessage("Hi {b} and {a} <link>x</link> {a}"))).toEqual({
      args: ["a", "b"],
      tags: ["link"],
      branchArgs: [],
    });
    expect(
      shapeOf(parseMessage("<link>a</link> <bold>b</bold> <link2>c</link2>")),
    ).toEqual({
      args: [],
      tags: ["bold", "link", "link2"],
      branchArgs: [],
    });
  });

  it("looks inside tags and branches", () => {
    expect(
      shapeOf(
        parseMessage(
          "{n, plural, one {<bold>{who}</bold> has # item} other {{who} has # items}}",
        ),
      ),
    ).toEqual({ args: ["who"], tags: ["bold"], branchArgs: ["n"] });
    expect(
      shapeOf(parseMessage("{g, select, a {<link>{x}</link>} other {y}}")),
    ).toEqual({
      args: ["x"],
      tags: ["link"],
      branchArgs: ["g"],
    });
  });

  it("is empty for plain text", () => {
    expect(shapeOf(parseMessage("Hello"))).toEqual({
      args: [],
      tags: [],
      branchArgs: [],
    });
  });
});

describe("validateTranslation", () => {
  it("accepts a translation with the same structure", () => {
    expect(validateTranslation("Hello {name}", "Hola {name}")).toBeNull();
    expect(validateTranslation("Save", "Guardar")).toBeNull();
  });

  it("accepts reordered tags and placeholders", () => {
    expect(
      validateTranslation(
        "Contact <link>our team</link> before <bold>Friday</bold>",
        "Antes del <bold>viernes</bold>, contacta con <link>nuestro equipo</link>",
      ),
    ).toBeNull();
    expect(
      validateTranslation("{first} then {second}", "{second}, {first}"),
    ).toBeNull();
  });

  it("accepts a placeholder used more than once", () => {
    expect(validateTranslation("{name}", "{name} {name}")).toBeNull();
  });

  it("accepts different plural categories", () => {
    const source = "{n, plural, one {# item} other {# items}}";
    expect(
      validateTranslation(
        source,
        "{n, plural, one {# a} few {# b} many {# c} other {# d}}",
      ),
    ).toBeNull();
    expect(
      validateTranslation(source, "{n, plural, other {# barang}}"),
    ).toBeNull();
  });

  it("reports a missing or added placeholder", () => {
    expect(validateTranslation("Hello {name}", "Hola")).toBe(
      "missing arguments: name",
    );
    expect(validateTranslation("Hello", "Hola {name}")).toBe(
      "unexpected arguments: name",
    );
    expect(validateTranslation("Hi {first}", "Hola {nombre}")).toBe(
      "missing arguments: first; unexpected arguments: nombre",
    );
    expect(validateTranslation("Hi {name}", "Hola {Name}")).toBe(
      "missing arguments: name; unexpected arguments: Name",
    );
  });

  it("reports a missing, added or renamed tag", () => {
    expect(validateTranslation("<link>x</link>", "x")).toBe(
      "missing tags: link",
    );
    expect(validateTranslation("x", "<bold>x</bold>")).toBe(
      "unexpected tags: bold",
    );
    expect(validateTranslation("<link>a</link>", "<enlace>a</enlace>")).toBe(
      "missing tags: link; unexpected tags: enlace",
    );
  });

  it("reports a renamed or flattened plural", () => {
    expect(
      validateTranslation(
        "{n, plural, other {#}}",
        "{count, plural, other {#}}",
      ),
    ).toBe(
      "missing plural/select arguments: n; unexpected plural/select arguments: count",
    );
    expect(
      validateTranslation("{n, plural, one {# item} other {# items}}", "items"),
    ).toBe("missing plural/select arguments: n");
  });

  it("reports placeholders before tags", () => {
    expect(validateTranslation("Hi {name} <bold>x</bold>", "Hola")).toBe(
      "missing arguments: name",
    );
  });

  it("reports a translation that does not parse", () => {
    expect(validateTranslation("Hello {name}", "Hola {name")).toBe(
      "translation failed to parse: Expected '}' or ',' in argument (at position 10)",
    );
    expect(
      validateTranslation("{n, plural, other {#}}", "{n, plural, one {#}}"),
    ).toBe(
      "translation failed to parse: A plural must include 'other' (at position 0)",
    );
  });

  it("reports a source that does not parse", () => {
    expect(validateTranslation("<bold>x", "x")).toBe(
      "source failed to parse: Missing </bold> (at position 7)",
    );
  });
});
