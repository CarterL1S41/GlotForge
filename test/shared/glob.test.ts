import { describe, expect, it } from "vitest";
import { globToRegExp, matchesAny } from "../../src/shared/glob";

/**
 * The globs in i18n.config.json and on --include / --exclude decide which
 * files are scanned, and so which messages a scoped run may prune.
 */

const matches = (glob: string, path: string) => globToRegExp(glob).test(path);

describe("globToRegExp", () => {
  it("matches the default include pattern", () => {
    const glob = "src/**/*.{ts,tsx,js,jsx}";
    expect(matches(glob, "src/a.ts")).toBe(true);
    expect(matches(glob, "src/app/page.tsx")).toBe(true);
    expect(matches(glob, "src/a/b/c/d.jsx")).toBe(true);
    expect(matches(glob, "src/a.css")).toBe(false);
    expect(matches(glob, "lib/a.ts")).toBe(false);
    expect(matches(glob, "src/a.tsx.bak")).toBe(false);
  });

  it("lets ** match any number of folders, none included", () => {
    expect(matches("src/**/x.ts", "src/x.ts")).toBe(true);
    expect(matches("src/**/x.ts", "src/a/x.ts")).toBe(true);
    expect(matches("src/**/x.ts", "src/a/b/x.ts")).toBe(true);
    expect(matches("src/**/x.ts", "src/a/y.ts")).toBe(false);
  });

  it("lets a trailing ** match everything below a folder", () => {
    expect(matches("src/app/audits/**", "src/app/audits/page.tsx")).toBe(true);
    expect(matches("src/app/audits/**", "src/app/audits/a/b/page.tsx")).toBe(
      true,
    );
    expect(matches("src/app/audits/**", "src/app/audit.tsx")).toBe(false);
    expect(matches("src/app/audits/**", "src/app/other/page.tsx")).toBe(false);
  });

  it("keeps * inside one folder", () => {
    expect(matches("src/*.ts", "src/a.ts")).toBe(true);
    expect(matches("src/*.ts", "src/a/b.ts")).toBe(false);
    expect(matches("src/*/page.tsx", "src/app/page.tsx")).toBe(true);
    expect(matches("src/*/page.tsx", "src/app/admin/page.tsx")).toBe(false);
  });

  it("lets ? match exactly one character", () => {
    expect(matches("file?.ts", "file1.ts")).toBe(true);
    expect(matches("file?.ts", "file.ts")).toBe(false);
    expect(matches("file?.ts", "file12.ts")).toBe(false);
    expect(matches("a?b", "a/b")).toBe(false);
  });

  it("matches any of the alternatives in braces", () => {
    expect(matches("*.{ts,tsx}", "a.ts")).toBe(true);
    expect(matches("*.{ts,tsx}", "a.tsx")).toBe(true);
    expect(matches("*.{ts,tsx}", "a.js")).toBe(false);
    expect(matches("*.{d.ts,js}", "types.d.ts")).toBe(true);
    expect(matches("*.{d.ts,js}", "typesdxts")).toBe(false);
  });

  it("takes an unclosed brace literally", () => {
    expect(matches("a{b", "a{b")).toBe(true);
  });

  it("takes dots, brackets and parentheses literally", () => {
    expect(matches("a.b", "a.b")).toBe(true);
    expect(matches("a.b", "axb")).toBe(false);
    expect(matches("src/app/[id]/page.tsx", "src/app/[id]/page.tsx")).toBe(
      true,
    );
    expect(matches("src/app/[id]/page.tsx", "src/app/i/page.tsx")).toBe(false);
    expect(matches("src/(admin)/**", "src/(admin)/users/page.tsx")).toBe(true);
    expect(matches("src/(admin)/**", "src/admin/users/page.tsx")).toBe(false);
    expect(matches("a+b.ts", "a+b.ts")).toBe(true);
    expect(matches("a+b.ts", "aab.ts")).toBe(false);
  });

  it("matches the whole path, not part of it", () => {
    expect(matches("src/*.ts", "x/src/a.ts")).toBe(false);
    expect(matches("src/*.ts", "src/a.ts.map")).toBe(false);
  });

  it("accepts a glob written with backslashes", () => {
    expect(matches("src\\**\\*.ts", "src/a/b.ts")).toBe(true);
  });
});

describe("matchesAny", () => {
  const patterns = ["src/**/*.ts", "lib/*.js"].map(globToRegExp);

  it("matches when any pattern does", () => {
    expect(matchesAny("src/a/b.ts", patterns)).toBe(true);
    expect(matchesAny("lib/x.js", patterns)).toBe(true);
    expect(matchesAny("docs/x.md", patterns)).toBe(false);
  });

  it("accepts a path written with backslashes", () => {
    expect(matchesAny("src\\a\\b.ts", patterns)).toBe(true);
  });

  it("matches nothing against no patterns", () => {
    expect(matchesAny("src/a.ts", [])).toBe(false);
  });
});
