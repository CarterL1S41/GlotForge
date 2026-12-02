import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import plugin from "../../src/eslint";

/**
 * The lint rules are what keep untranslated text from being merged. They
 * run here through ESLint itself, on small pieces of JSX.
 */

interface Found {
  rule: string | null;
  id: string | undefined;
  message: string;
}

/** Lint a JSX snippet with both rules on; `options` go to no-bare-text. */
function lint(code: string, options?: Record<string, unknown>): Found[] {
  const config = {
    files: ["**/*.jsx"],
    plugins: { glotforge: plugin },
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: {
      "glotforge/no-bare-text": options ? ["error", options] : "error",
      "glotforge/no-block-in-trans": "error",
    },
  };
  const messages = new Linter().verify(code, [config] as never, { filename: "sample.jsx" });
  for (const message of messages) {
    // A parse failure would hide every real result.
    expect(message.fatal, message.message).toBeFalsy();
  }
  return messages.map((message) => ({
    rule: message.ruleId,
    id: message.messageId,
    message: message.message,
  }));
}

const ids = (code: string, options?: Record<string, unknown>) =>
  lint(code, options).map((found) => found.id);

describe("the plugin", () => {
  it("is named glotforge and offers both rules", () => {
    expect(plugin.meta.name).toBe("glotforge");
    expect(Object.keys(plugin.rules).sort()).toEqual(["no-bare-text", "no-block-in-trans"]);
  });

  it("has a recommended config that turns both rules on for JSX files", () => {
    const recommended = plugin.configs.recommended as {
      files: string[];
      plugins: Record<string, unknown>;
      rules: Record<string, string>;
    };
    expect(recommended.files).toEqual(["**/*.{jsx,tsx}"]);
    expect(recommended.plugins.glotforge).toBe(plugin);
    expect(recommended.rules).toEqual({
      "glotforge/no-bare-text": "error",
      "glotforge/no-block-in-trans": "error",
    });
  });

  it("runs as the recommended config", () => {
    const messages = new Linter().verify(
      "const x = <p>Hello</p>;",
      [
        { ...(plugin.configs.recommended as object), languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
      ] as never,
      { filename: "sample.jsx" },
    );
    expect(messages.map((message) => message.ruleId)).toEqual(["glotforge/no-bare-text"]);
  });
});

describe("no-bare-text on JSX text", () => {
  it("flags text that is not wrapped", () => {
    const found = lint("const x = <p>Hello</p>;");
    expect(found).toHaveLength(1);
    expect(found[0].rule).toBe("glotforge/no-bare-text");
    expect(found[0].id).toBe("bareText");
    expect(found[0].message).toContain("wrap it in <Trans>");
  });

  it("flags text in any script", () => {
    expect(ids("const x = <p>保存</p>;")).toEqual(["bareText"]);
    expect(ids("const x = <p>Сохранить</p>;")).toEqual(["bareText"]);
  });

  it("flags each piece of bare text", () => {
    expect(ids("const x = <div><h1>Title</h1><p>Body</p></div>;")).toEqual([
      "bareText",
      "bareText",
    ]);
  });

  it("accepts text inside <Trans>, however deep", () => {
    expect(ids("const x = <p><Trans>Hello</Trans></p>;")).toEqual([]);
    expect(ids('const x = <Trans>Contact <a href="/x">our <b>team</b></a></Trans>;')).toEqual([]);
  });

  it("accepts text that has no letters", () => {
    expect(ids("const x = <p>{count} / {total}</p>;")).toEqual([]);
    expect(ids("const x = <p>123</p>;")).toEqual([]);
    expect(ids("const x = <p>  </p>;")).toEqual([]);
  });

  it("accepts expressions, which it cannot judge", () => {
    expect(ids("const x = <p>{label}</p>;")).toEqual([]);
    expect(ids('const x = <p>{"Hello"}</p>;')).toEqual([]);
  });
});

describe("no-bare-text on attributes", () => {
  it("flags a string in a user-facing attribute", () => {
    const found = lint('const x = <input placeholder="Search" />;');
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe("bareAttribute");
    expect(found[0].message).toContain('"placeholder"');
  });

  it.each([
    ["placeholder"],
    ["aria-label"],
    ["aria-description"],
    ["aria-roledescription"],
    ["aria-valuetext"],
    ["title"],
    ["alt"],
    ["label"],
  ])("watches %s by default", (attribute) => {
    expect(ids(`const x = <i ${attribute}="Hello" />;`)).toEqual(["bareAttribute"]);
  });

  it("flags a string or an untagged template in braces", () => {
    expect(ids('const x = <input placeholder={"Search"} />;')).toEqual(["bareAttribute"]);
    expect(ids("const x = <input placeholder={`Search ${scope}`} />;")).toEqual(["bareAttribute"]);
  });

  it("accepts t in any form", () => {
    expect(ids("const x = <input placeholder={t`Search`} />;")).toEqual([]);
    expect(ids('const x = <input placeholder={t("Search")} />;')).toEqual([]);
    expect(ids("const x = <input placeholder={label} />;")).toEqual([]);
  });

  it("accepts a value with no letters", () => {
    expect(ids('const x = <input placeholder="123" />;')).toEqual([]);
    expect(ids('const x = <input placeholder="" />;')).toEqual([]);
  });

  it("leaves other attributes alone", () => {
    expect(ids('const x = <a className="btn primary" href="/home" data-id="main" />;')).toEqual([]);
  });
});

describe("no-bare-text options", () => {
  it("accepts strings listed in allowedStrings, as text or attribute", () => {
    const options = { allowedStrings: ["Acme"] };
    expect(ids("const x = <p>Acme</p>;", options)).toEqual([]);
    expect(ids("const x = <p> Acme </p>;", options)).toEqual([]);
    expect(ids('const x = <img alt="Acme" />;', options)).toEqual([]);
    // Only the exact string is allowed.
    expect(ids("const x = <p>Acme rocks</p>;", options)).toEqual(["bareText"]);
  });

  it("watches only the attributes it is given", () => {
    const options = { attributes: ["data-tip"] };
    expect(ids('const x = <i data-tip="Hello" />;', options)).toEqual(["bareAttribute"]);
    expect(ids('const x = <input placeholder="Search" />;', options)).toEqual([]);
  });
});

describe("no-bare-text and ordinary code", () => {
  it("never flags strings outside JSX", () => {
    const code = [
      'console.error("Failed to save");',
      'logger.info("User signed in");',
      'throw new Error("Something broke");',
      'const status = "Pending review";',
      'fetch("/api", { method: "POST", body: JSON.stringify({ note: "Hello" }) });',
    ].join("\n");
    expect(ids(code)).toEqual([]);
  });
});

describe("no-block-in-trans", () => {
  it("flags a block element inside <Trans>", () => {
    const found = lint("const x = <Trans><div>Hello</div></Trans>;");
    expect(found).toHaveLength(1);
    expect(found[0].rule).toBe("glotforge/no-block-in-trans");
    expect(found[0].id).toBe("blockElement");
    expect(found[0].message).toContain("<div>");
  });

  it.each([["p"], ["section"], ["ul"], ["li"], ["h1"], ["table"], ["form"], ["blockquote"]])(
    "flags <%s>",
    (element) => {
      expect(ids(`const x = <Trans><${element}>Hello</${element}></Trans>;`)).toEqual([
        "blockElement",
      ]);
    },
  );

  it("flags a block element nested inside an inline one", () => {
    expect(ids("const x = <Trans><span><p>Hello</p></span></Trans>;")).toEqual(["blockElement"]);
  });

  it("flags a self-closing block element", () => {
    expect(ids("const x = <Trans>Above<hr />Below</Trans>;")).toEqual(["blockElement"]);
  });

  it("flags a <Trans> inside a <Trans>", () => {
    expect(ids("const x = <Trans>Outer <Trans>inner</Trans></Trans>;")).toEqual(["nestedTrans"]);
  });

  it("accepts inline elements and components", () => {
    expect(
      ids('const x = <Trans>Read <a href="/x">the <b>guide</b></a><br />or <Tip>ask</Tip></Trans>;'),
    ).toEqual([]);
  });

  it("accepts block elements around <Trans>", () => {
    expect(ids("const x = <div><p><Trans>Hello</Trans></p></div>;")).toEqual([]);
  });
});
