import { describe, expect, it } from "vitest";
import { analyzeSource } from "../../src/compiler/analyze";
import { hashMessage } from "../../src/shared/hash";

/**
 * analyzeSource is the one walk the extractor and the loader share. The
 * extractor keeps the messages it finds; the loader keeps the rewritten
 * code. Both come from the same pass, so the hash in the catalog and the
 * hash baked into the build cannot drift apart.
 */

const HEADER = 'import { Trans, Plural, t, msg } from "glotforge";\n';
const RSQUO = String.fromCodePoint(0x2019);

function analyze(body: string, file = "example.tsx") {
  return analyzeSource(HEADER + body, file);
}

/** The messages found, without hashes and line numbers. */
function found(body: string) {
  return analyze(body).messages.map(({ message, context, voice }) => ({
    message,
    context,
    voice,
  }));
}

function problems(body: string): string[] {
  return analyze(body).diagnostics.map((diagnostic) => diagnostic.problem);
}

describe("<Trans>", () => {
  it("extracts static text", () => {
    expect(found("const x = <Trans>Save your changes</Trans>;")).toEqual([
      { message: "Save your changes" },
    ]);
  });

  it("turns inline elements into tags", () => {
    expect(
      found(
        'const x = <Trans>Contact <a href="/support">our team</a> before <b>Friday</b></Trans>;',
      ),
    ).toEqual([
      { message: "Contact <link>our team</link> before <bold>Friday</bold>" },
    ]);
  });

  it("names components by their lowercased name", () => {
    expect(
      found(
        'const x = <Trans>See <HelpLink topic="x">the guide</HelpLink></Trans>;',
      ),
    ).toEqual([{ message: "See <helplink>the guide</helplink>" }]);
  });

  it("writes an element without content as a self-closing tag", () => {
    expect(found("const x = <Trans>Line one<br />line two</Trans>;")).toEqual([
      { message: "Line one<br/>line two" },
    ]);
  });

  it("turns expressions into named placeholders", () => {
    expect(found("const x = <Trans>Hello <b>{user.name}</b></Trans>;")).toEqual(
      [{ message: "Hello <bold>{name}</bold>" }],
    );
    expect(found("const x = <Trans>Total: {getTotal()}</Trans>;")).toEqual([
      { message: "Total: {getTotal}" },
    ]);
    expect(found("const x = <Trans>Sum: {a + b}</Trans>;")).toEqual([
      { message: "Sum: {value}" },
    ]);
  });

  it("numbers repeated tag and placeholder names", () => {
    expect(
      found(
        'const x = <Trans><a href="/a">one</a> and <a href="/b">two</a></Trans>;',
      ),
    ).toEqual([{ message: "<link>one</link> and <link2>two</link2>" }]);
    expect(found("const x = <Trans>{a.name} and {b.name}</Trans>;")).toEqual([
      { message: "{name} and {name2}" },
    ]);
  });

  it("joins text written across lines the way the JSX compiler does", () => {
    const body = [
      "const x = (",
      "  <Trans>",
      "    Save your changes",
      "    before leaving.",
      "  </Trans>",
      ");",
    ].join("\n");
    expect(found(body)).toEqual([
      { message: "Save your changes before leaving." },
    ]);
  });

  it("decodes entities", () => {
    expect(found("const x = <Trans>Don&rsquo;t stop</Trans>;")).toEqual([
      { message: `Don${RSQUO}t stop` },
    ]);
  });

  it("takes string expressions as literal text", () => {
    expect(found('const x = <Trans>Hello{" "}<b>there</b></Trans>;')).toEqual([
      { message: "Hello <bold>there</bold>" },
    ]);
    expect(found('const x = <Trans>Use {"{braces}"} here</Trans>;')).toEqual([
      { message: "Use \\{braces\\} here" },
    ]);
  });

  it("skips comments", () => {
    expect(found("const x = <Trans>Hello {/* note */}world</Trans>;")).toEqual([
      { message: "Hello world" },
    ]);
  });

  it("carries the context and hashes with it", () => {
    const result = analyze(
      'const x = <Trans context="verb, as in publish a post">Post</Trans>;',
    );
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0].context).toBe("verb, as in publish a post");
    expect(result.messages[0].hash).toBe(
      hashMessage("Post", "verb, as in publish a post"),
    );
    expect(result.messages[0].hash).not.toBe(hashMessage("Post"));
  });

  it("trusts a message that is already compiled and leaves the code alone", () => {
    const body =
      'const x = <Trans id="abc" message="Hello {name}" values={{ name }}>Hello {name}</Trans>;';
    const result = analyze(body);
    expect(
      result.messages.map(({ hash, message }) => ({ hash, message })),
    ).toEqual([{ hash: "abc", message: "Hello {name}" }]);
    expect(result.code).toBe(HEADER + body);
  });

  it("reports an empty <Trans>", () => {
    expect(problems("const x = <Trans></Trans>;")).toEqual(["empty <Trans>"]);
    expect(problems("const x = <Trans> </Trans>;")).toEqual(["empty <Trans>"]);
    expect(found("const x = <Trans> </Trans>;")).toEqual([]);
  });

  it("reports a context that is not a string literal", () => {
    expect(problems("const x = <Trans context={ctx}>Post</Trans>;")).toEqual([
      "context must be a string literal",
    ]);
    expect(found("const x = <Trans context={ctx}>Post</Trans>;")).toEqual([]);
  });

  it("reports a fragment", () => {
    expect(problems("const x = <Trans>a <>b</> c</Trans>;")).toContain(
      "fragments are not supported inside <Trans>",
    );
  });

  it("reports a t template inside an expression", () => {
    const reported = problems("const x = <Trans>Hello {format(t`x`)}</Trans>;");
    expect(reported).toHaveLength(1);
    expect(reported[0]).toContain(
      "inside a <Trans> expression is not supported",
    );
  });
});

describe("<Plural>", () => {
  it("builds the plural message with branches in canonical order", () => {
    expect(
      found(
        'const x = <Plural value={count} one="# item" other="# items" _0="No items" />;',
      ),
    ).toEqual([
      {
        message: "{value, plural, =0 {No items} one {# item} other {# items}}",
      },
    ]);
  });

  it("gives the same message whatever order the props are written in", () => {
    const a = analyze(
      'const x = <Plural value={n} other="# items" _0="None" one="# item" />;',
    );
    const b = analyze(
      'const x = <Plural _0="None" one="# item" other="# items" value={n} />;',
    );
    expect(a.messages[0].message).toBe(
      "{value, plural, =0 {None} one {# item} other {# items}}",
    );
    expect(b.messages[0].hash).toBe(a.messages[0].hash);
  });

  it("accepts the paired form and braces around a string", () => {
    expect(
      found('const x = <Plural value={n} other={"# things"}></Plural>;'),
    ).toEqual([{ message: "{value, plural, other {# things}}" }]);
  });

  it("carries the context", () => {
    expect(
      found(
        'const x = <Plural value={n} other="# posts" context="blog posts" />;',
      ),
    ).toEqual([
      { message: "{value, plural, other {# posts}}", context: "blog posts" },
    ]);
  });

  it("reports a missing other branch", () => {
    expect(problems('const x = <Plural value={n} one="# item" />;')).toEqual([
      '<Plural> requires an "other" branch',
    ]);
    expect(found('const x = <Plural value={n} one="# item" />;')).toEqual([]);
  });

  it("reports a branch that is not a string literal", () => {
    expect(
      problems('const x = <Plural value={n} one={label} other="# items" />;'),
    ).toEqual(['<Plural> branch "one" must be a string literal']);
  });

  it("reports branch text the grammar cannot read", () => {
    const reported = problems('const x = <Plural value={n} other="a < b" />;');
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatch(/^message does not parse: Malformed tag/);
    expect(found('const x = <Plural value={n} other="a < b" />;')).toEqual([]);
  });
});

describe("t and msg", () => {
  it("extracts a tagged template", () => {
    expect(found("const x = t`Failed to save transaction`;")).toEqual([
      { message: "Failed to save transaction" },
    ]);
    expect(found("const x = msg`Admin`;")).toEqual([{ message: "Admin" }]);
  });

  it("names the placeholders of an interpolated template", () => {
    expect(found("const x = t`Welcome back, ${user.firstName}`;")).toEqual([
      { message: "Welcome back, {firstName}" },
    ]);
    expect(found("const x = t`${a.x} and ${b.x}`;")).toEqual([
      { message: "{x} and {x2}" },
    ]);
  });

  it("escapes braces written in a template or a plain string", () => {
    expect(found("const x = t`Use {braces}`;")).toEqual([
      { message: "Use \\{braces\\}" },
    ]);
    expect(found('const x = t("Hello {name}");')).toEqual([
      { message: "Hello \\{name\\}" },
    ]);
    expect(found('const x = t("a < b");')).toEqual([{ message: "a \\< b" }]);
  });

  it("extracts the plain-string form with its context", () => {
    expect(
      found('const x = t("Wire", { context: "wire as in wire request" });'),
    ).toEqual([{ message: "Wire", context: "wire as in wire request" }]);
    expect(
      found('const x = msg("Admin", { context: "module name" });'),
    ).toEqual([{ message: "Admin", context: "module name" }]);
  });

  it("reads the descriptor form as raw grammar", () => {
    expect(
      found(
        'const x = t({ message: "{count, plural, one {# item} other {# items}}", values: { count } });',
      ),
    ).toEqual([{ message: "{count, plural, one {# item} other {# items}}" }]);
  });

  it("keeps the id of a descriptor that already has one", () => {
    const body = 'const x = t({ id: "x1", message: "Hi" });';
    const result = analyze(body);
    expect(
      result.messages.map(({ hash, message }) => ({ hash, message })),
    ).toEqual([{ hash: "x1", message: "Hi" }]);
    expect(result.code).toBe(HEADER + body);
  });

  it("reports options that are not an inline object", () => {
    expect(problems('const x = t("Hi", options);')).toEqual([
      "t() options must be an inline object literal",
    ]);
    expect(found('const x = t("Hi", options);')).toEqual([]);
  });

  it("reports a descriptor message the grammar cannot read", () => {
    const reported = problems('const x = t({ message: "a < b" });');
    expect(reported).toHaveLength(1);
    expect(reported[0]).toMatch(/^message does not parse: Malformed tag/);
  });

  it("ignores calls that are not t or msg, and text it cannot see", () => {
    expect(found('const x = translate("Hi");')).toEqual([]);
    expect(found('const x = i18n.t("Hi");')).toEqual([]);
    expect(found("const x = t(label);")).toEqual([]);
    expect(found('const x = t("");')).toEqual([]);
  });

  it("works in a .ts file", () => {
    const result = analyze("export const label = t`Saved`;", "labels.ts");
    expect(result.messages.map((m) => m.message)).toEqual(["Saved"]);
  });
});

describe("voice markers", () => {
  it("reads a key, a bare marker and true", () => {
    expect(found('const x = <Trans voice="intro">Welcome.</Trans>;')).toEqual([
      { message: "Welcome.", voice: "intro" },
    ]);
    expect(found("const x = <Trans voice>Thank you.</Trans>;")).toEqual([
      { message: "Thank you.", voice: true },
    ]);
    expect(found("const x = <Trans voice={true}>Thank you.</Trans>;")).toEqual([
      { message: "Thank you.", voice: true },
    ]);
    expect(found('const x = <Trans voice={"intro"}>Welcome.</Trans>;')).toEqual(
      [{ message: "Welcome.", voice: "intro" }],
    );
  });

  it("reads false as not voiced", () => {
    const result = analyze(
      "const x = <Trans voice={false}>Thank you.</Trans>;",
    );
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0].voice).toBeUndefined();
    expect(result.diagnostics).toEqual([]);
  });

  it("reads the marker on t and msg", () => {
    expect(found('const x = t("Done.", { voice: true });')).toEqual([
      { message: "Done.", voice: true },
    ]);
    expect(
      found('const x = msg("Read the passage aloud.", { voice: "step-1" });'),
    ).toEqual([{ message: "Read the passage aloud.", voice: "step-1" }]);
  });

  it("does not let the marker change the hash", () => {
    const voiced = analyze('const x = <Trans voice="intro">Welcome.</Trans>;');
    const plain = analyze("const x = <Trans>Welcome.</Trans>;");
    expect(voiced.messages[0].hash).toBe(plain.messages[0].hash);
  });

  it("reports a marker it cannot read and skips the message", () => {
    const expected = [
      "voice must be a bare attribute, true, or a non-empty string literal key",
    ];
    expect(problems("const x = <Trans voice={key}>Welcome.</Trans>;")).toEqual(
      expected,
    );
    expect(problems('const x = <Trans voice="">Welcome.</Trans>;')).toEqual(
      expected,
    );
    expect(problems('const x = t("Done.", { voice: key });')).toEqual(expected);
    expect(found("const x = <Trans voice={key}>Welcome.</Trans>;")).toEqual([]);
  });

  it("drops the marker from a message that is not fixed text, and says so", () => {
    const result = analyze('const x = <Trans voice="hi">Hello {name}</Trans>;');
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0].message).toBe("Hello {name}");
    expect(result.messages[0].voice).toBeUndefined();
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].problem).toContain(
      "voiced message contains a placeholder {name}",
    );
  });
});

const COMPONENT = [
  "export function Welcome({ user, count }) {",
  "  const title = t`Welcome back, ${user.firstName}`;",
  "  return (",
  "    <section title={title}>",
  "      <p>",
  "        <Trans>",
  '          Contact <a href="/support">our team</a> before <b>Friday</b>',
  "        </Trans>",
  "      </p>",
  '      <Trans context="wire as in wire request">Wire</Trans>',
  '      <Trans voice="intro">Welcome to the training.</Trans>',
  '      <Plural value={count} one="# item" other="# items" _0="No items" />',
  '      <input placeholder={t("Search", { context: "verb" })} />',
  "    </section>",
  "  );",
  "}",
  'export const LABEL = msg("Admin");',
  "",
].join("\n");

describe("hashes", () => {
  it("are hashMessage of the message and its context, for every message", () => {
    const { messages } = analyze(COMPONENT);
    expect(messages.map((m) => m.message)).toEqual([
      "Welcome back, {firstName}",
      "Contact <link>our team</link> before <bold>Friday</bold>",
      "Wire",
      "Welcome to the training.",
      "{value, plural, =0 {No items} one {# item} other {# items}}",
      "Search",
      "Admin",
    ]);
    for (const message of messages) {
      expect(message.hash).toBe(hashMessage(message.message, message.context));
    }
  });

  it("are the same wherever the same text appears", () => {
    const { messages } = analyze(
      [
        "const a = <Trans>Save</Trans>;",
        "const b = t`Save`;",
        'const c = msg("Save");',
      ].join("\n"),
    );
    expect(messages).toHaveLength(3);
    expect(new Set(messages.map((m) => m.hash)).size).toBe(1);
  });
});

describe("line numbers", () => {
  it("point at the line each message starts on", () => {
    const { messages } = analyze(COMPONENT);
    // Line 1 is the import; the component starts on line 2.
    expect(messages.map((m) => m.line)).toEqual([3, 7, 11, 12, 13, 14, 18]);
  });

  it("are reported with diagnostics too", () => {
    const { diagnostics } = analyze(
      ["const a = 1;", "const x = <Trans></Trans>;"].join("\n"),
    );
    expect(diagnostics).toEqual([{ line: 3, problem: "empty <Trans>" }]);
  });
});

describe("the rewritten code", () => {
  it("bakes id, message and values into <Trans>", () => {
    const hash = hashMessage("Hello <bold>{name}</bold>");
    expect(
      analyze("const x = <Trans>Hello <b>{user.name}</b></Trans>;").code,
    ).toBe(
      HEADER +
        `const x = <Trans id="${hash}" message={"Hello <bold>{name}</bold>"} values={{ "name": (user.name) }}>Hello <b>{user.name}</b></Trans>;`,
    );
  });

  it("rewrites t templates and plain strings to the descriptor form", () => {
    const welcome = hashMessage("Welcome back, {firstName}");
    expect(analyze("const x = t`Welcome back, ${user.firstName}`;").code).toBe(
      HEADER +
        `const x = t({ id: "${welcome}", message: "Welcome back, {firstName}", values: { "firstName": (user.firstName) } });`,
    );
    const wire = hashMessage("Wire", "wire as in wire request");
    expect(
      analyze('const x = t("Wire", { context: "wire as in wire request" });')
        .code,
    ).toBe(
      HEADER +
        `const x = t({ id: "${wire}", message: "Wire", context: "wire as in wire request" });`,
    );
  });

  it("keeps msg as msg and carries the voice marker", () => {
    const hash = hashMessage("Read the passage aloud.");
    expect(
      analyze('const x = msg("Read the passage aloud.", { voice: "step-1" });')
        .code,
    ).toBe(
      HEADER +
        `const x = msg({ id: "${hash}", message: "Read the passage aloud.", voice: "step-1" });`,
    );
  });

  it("adds the id to a descriptor", () => {
    const message = "{count, plural, one {# item} other {# items}}";
    expect(
      analyze(`const x = t({ message: "${message}", values: { count } });`)
        .code,
    ).toBe(
      HEADER +
        `const x = t({ id: "${hashMessage(message)}", message: "${message}", values: { count } });`,
    );
  });

  it("is what it was for a whole component", () => {
    expect(analyze(COMPONENT).code).toMatchInlineSnapshot(`
      "import { Trans, Plural, t, msg } from "glotforge";
      export function Welcome({ user, count }) {
        const title = t({ id: "1wyi3vdpibw", message: "Welcome back, {firstName}", values: { "firstName": (user.firstName) } });
        return (
          <section title={title}>
            <p>
              <Trans id="2a5gq1q0hsx" message={"Contact <link>our team</link> before <bold>Friday</bold>"}>
                Contact <a href="/support">our team</a> before <b>Friday</b>
              </Trans>
            </p>
            <Trans context="wire as in wire request" id="craaodr6ob" message={"Wire"}>Wire</Trans>
            <Trans voice="intro" id="1fc6qh5ybnv" message={"Welcome to the training."}>Welcome to the training.</Trans>
            <Plural value={count} one="# item" other="# items" _0="No items"  id="dx3i6uwaql" message={"{value, plural, =0 {No items} one {# item} other {# items}}"}/>
            <input placeholder={t({ id: "2t7jjt8ncp", message: "Search", context: "verb" })} />
          </section>
        );
      }
      export const LABEL = msg({ id: "bkev3f8gv", message: "Admin" });
      "
    `);
  });

  it("adds no lines, so stack traces and source maps keep their line numbers", () => {
    const { code } = analyze(COMPONENT);
    expect(code.split("\n")).toHaveLength(
      (HEADER + COMPONENT).split("\n").length,
    );
  });

  it("does not change when it is analyzed again", () => {
    const first = analyze(COMPONENT);
    const second = analyzeSource(first.code, "example.tsx");
    expect(second.code).toBe(first.code);
    expect(second.diagnostics).toEqual([]);
    // Every message found the second time is one found the first time.
    const firstHashes = new Set(first.messages.map((m) => m.hash));
    for (const message of second.messages) {
      expect(firstHashes.has(message.hash)).toBe(true);
    }
  });
});

describe("files that do not use GlotForge", () => {
  it("come back untouched, with nothing found", () => {
    const source =
      "export const x = <Trans>Hello</Trans>;\nexport const y = t`Hi`;\n";
    const result = analyzeSource(source, "other.tsx");
    expect(result.code).toBe(source);
    expect(result.messages).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it("are still read when they only use the useT hook", () => {
    const source =
      'import { useT } from "./i18n";\nconst t = useT();\nconst x = t`Hi`;\n';
    const result = analyzeSource(source, "hook.tsx");
    expect(result.messages.map((m) => m.message)).toEqual(["Hi"]);
  });
});
