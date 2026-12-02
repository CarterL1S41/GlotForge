import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  catalogPath,
  manifestPath,
  readCatalog,
  readManifest,
  writeCatalog,
  writeManifest,
} from "../../src/cli/catalog";
import { loadEnvFiles } from "../../src/cli/env";
import type { ResolvedConfig } from "../../src/shared/types";
import {
  fileExists,
  makeProject,
  readFile,
  removeProjects,
  writeFile,
} from "../helpers/project";

/**
 * Catalog files are committed, so how they are written matters: sorted
 * keys and LF endings keep git diffs small and the same on every machine.
 */

const config = { catalogDir: "i18n" } as unknown as ResolvedConfig;

afterEach(removeProjects);

describe("catalog files", () => {
  it("live under the catalog directory", () => {
    const dir = makeProject();
    expect(manifestPath(config, dir)).toBe(
      path.join(dir, "i18n", "messages.json"),
    );
    expect(catalogPath(config, dir, "es-ES")).toBe(
      path.join(dir, "i18n", "catalog", "es-ES.json"),
    );
  });

  it("read as empty when they do not exist yet", () => {
    const dir = makeProject();
    expect(readManifest(config, dir)).toEqual({});
    expect(readCatalog(config, dir, "es-ES")).toEqual({});
  });

  it("are written with sorted keys, two-space indent, LF endings and a final newline", () => {
    const dir = makeProject();
    writeCatalog(config, dir, "es-ES", { b2: "Dos", a1: "Uno", c3: "Tres" });
    expect(readFile(dir, "i18n/catalog/es-ES.json")).toBe(
      '{\n  "a1": "Uno",\n  "b2": "Dos",\n  "c3": "Tres"\n}\n',
    );
  });

  it("are written the same whatever order the entries were added in", () => {
    const dir = makeProject();
    writeCatalog(config, dir, "es-ES", { a1: "Uno", b2: "Dos" });
    const first = readFile(dir, "i18n/catalog/es-ES.json");
    writeCatalog(config, dir, "es-ES", { b2: "Dos", a1: "Uno" });
    expect(readFile(dir, "i18n/catalog/es-ES.json")).toBe(first);
  });

  it("keep text in other scripts as written", () => {
    const dir = makeProject();
    writeCatalog(config, dir, "ja-JP", { a1: "保存" });
    expect(readFile(dir, "i18n/catalog/ja-JP.json")).toContain('"保存"');
    expect(readCatalog(config, dir, "ja-JP")).toEqual({ a1: "保存" });
  });

  it("create the directories they need", () => {
    const dir = makeProject();
    expect(fileExists(dir, "i18n")).toBe(false);
    writeManifest(config, dir, {
      a1: { message: "Save", origins: ["src/a.tsx:2"] },
    });
    expect(fileExists(dir, "i18n/messages.json")).toBe(true);
    expect(readManifest(config, dir)).toEqual({
      a1: { message: "Save", origins: ["src/a.tsx:2"] },
    });
  });

  it("name the file when its JSON is broken", () => {
    const dir = makeProject({ "i18n/catalog/es-ES.json": '{ "a1": ' });
    expect(() => readCatalog(config, dir, "es-ES")).toThrow(
      /es-ES\.json is not valid JSON/,
    );
  });
});

describe("loadEnvFiles", () => {
  // Names nothing else sets, removed again after every test.
  const PREFIX = "GLOTFORGE_TEST_ENV_";

  afterEach(() => {
    for (const name of Object.keys(process.env)) {
      if (name.startsWith(PREFIX)) delete process.env[name];
    }
  });

  it("reads .env.local and .env, the first one winning", () => {
    const dir = makeProject({
      ".env.local": `${PREFIX}A=from-local\n`,
      ".env": `${PREFIX}A=from-env\n${PREFIX}B=only-in-env\n`,
    });
    loadEnvFiles(dir);
    expect(process.env[`${PREFIX}A`]).toBe("from-local");
    expect(process.env[`${PREFIX}B`]).toBe("only-in-env");
  });

  it("never replaces a variable the environment already has", () => {
    process.env[`${PREFIX}C`] = "real";
    const dir = makeProject({ ".env": `${PREFIX}C=from-file\n` });
    loadEnvFiles(dir);
    expect(process.env[`${PREFIX}C`]).toBe("real");
  });

  it("strips quotes, skips comments and blank lines, and accepts export", () => {
    const dir = makeProject({
      ".env": [
        "# a comment",
        "",
        `${PREFIX}D="double quoted"`,
        `${PREFIX}E='single quoted'`,
        `export ${PREFIX}F=exported`,
        `  ${PREFIX}G = spaced  `,
        `${PREFIX}H=a=b`,
        `${PREFIX}I={"client_email":"a@b.c"}`,
      ].join("\r\n"),
    });
    loadEnvFiles(dir);
    expect(process.env[`${PREFIX}D`]).toBe("double quoted");
    expect(process.env[`${PREFIX}E`]).toBe("single quoted");
    expect(process.env[`${PREFIX}F`]).toBe("exported");
    expect(process.env[`${PREFIX}G`]).toBe("spaced");
    expect(process.env[`${PREFIX}H`]).toBe("a=b");
    // A JSON value, such as a service-account key, comes through whole.
    expect(process.env[`${PREFIX}I`]).toBe('{"client_email":"a@b.c"}');
  });

  it("ignores lines that are not KEY=VALUE", () => {
    const dir = makeProject({
      ".env": [
        "no equals sign",
        "=no-name",
        "1BAD=starts-with-digit",
        "bad-name=dash",
      ].join("\n"),
    });
    const before = Object.keys(process.env).length;
    loadEnvFiles(dir);
    expect(Object.keys(process.env).length).toBe(before);
  });

  it("does nothing when there are no env files", () => {
    const dir = makeProject();
    writeFile(dir, "other.txt", "x");
    expect(() => loadEnvFiles(dir)).not.toThrow();
  });
});
