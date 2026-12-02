import { describe, expect, it } from "vitest";
import { analyzeSource } from "../../src/compiler/analyze";
import loader, { transform } from "../../src/loader";
import { hashMessage } from "../../src/shared/hash";

/**
 * The loader is the thin wrapper a bundler calls for each source file. It
 * returns the rewritten code and turns the extractor's diagnostics into
 * build warnings.
 */

const HEADER = 'import { Trans, t } from "glotforge";\n';
const FILE = "/app/src/components/welcome.tsx";

/** Run the loader the way a bundler does, collecting its warnings. */
function run(source: string, file = FILE) {
  const warnings: string[] = [];
  const code = loader.call(
    {
      resourcePath: file,
      emitWarning: (warning: Error) => warnings.push(warning.message),
    },
    source,
  );
  return { code, warnings };
}

describe("the loader", () => {
  it("returns a file that does not use GlotForge exactly as it came", () => {
    const source = "export const x = <p>Hello</p>;\n";
    const { code, warnings } = run(source);
    expect(code).toBe(source);
    expect(warnings).toEqual([]);
  });

  it("bakes the hash and message into a file that does", () => {
    const source = HEADER + "export const x = <Trans>Save</Trans>;\n";
    const { code, warnings } = run(source);
    expect(code).toBe(
      HEADER +
        `export const x = <Trans id="${hashMessage("Save")}" message={"Save"}>Save</Trans>;\n`,
    );
    expect(warnings).toEqual([]);
  });

  it("returns what analyzeSource returns for the same file", () => {
    const source =
      HEADER +
      "export const a = <Trans>Hello <b>{user.name}</b></Trans>;\n" +
      "export const b = t`Welcome back, ${user.firstName}`;\n";
    expect(run(source).code).toBe(analyzeSource(source, FILE).code);
  });

  it("reports problems as build warnings that name the file and line", () => {
    const source =
      HEADER +
      "export const a = <Trans></Trans>;\nexport const b = <Trans context={c}>Post</Trans>;\n";
    const { warnings } = run(source);
    expect(warnings).toEqual([
      `[glotforge] ${FILE}:2 empty <Trans>`,
      `[glotforge] ${FILE}:3 context must be a string literal`,
    ]);
  });

  it("still returns code when a file has problems", () => {
    const source =
      HEADER +
      "export const a = <Trans></Trans>;\nexport const b = <Trans>Save</Trans>;\n";
    expect(run(source).code).toContain(`id="${hashMessage("Save")}"`);
  });

  it("works for a bundler that offers no way to warn", () => {
    const source = HEADER + "export const a = <Trans></Trans>;\n";
    expect(() => loader.call({ resourcePath: FILE }, source)).not.toThrow();
  });

  it("reads a .ts file as TypeScript without JSX", () => {
    const source =
      HEADER +
      "export const label = t`Saved`;\nexport const n = <number>(1 as unknown);\n";
    const { code, warnings } = run(source, "/app/src/labels.ts");
    expect(code).toContain(
      `t({ id: "${hashMessage("Saved")}", message: "Saved" })`,
    );
    expect(warnings).toEqual([]);
  });
});

describe("transform", () => {
  it("returns the code and the diagnostics for a custom build step", () => {
    const source =
      HEADER +
      "export const a = <Trans></Trans>;\nexport const b = <Trans>Save</Trans>;\n";
    const result = transform(source, FILE);
    expect(result.code).toBe(analyzeSource(source, FILE).code);
    expect(result.diagnostics).toEqual([{ line: 2, problem: "empty <Trans>" }]);
  });

  it("leaves a file that does not use GlotForge alone", () => {
    const source = "export const x = 1;\n";
    expect(transform(source, FILE)).toEqual({ code: source, diagnostics: [] });
  });
});
