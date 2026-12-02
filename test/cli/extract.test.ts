import { afterEach, describe, expect, it } from "vitest";
import { readCatalog, readManifest, writeCatalog } from "../../src/cli/catalog";
import { loadConfig } from "../../src/cli/config";
import { runExtract } from "../../src/cli/extract";
import {
  readVoiceManifest,
  writeVoiceManifest,
} from "../../src/cli/voice-catalog";
import { hashMessage } from "../../src/shared/hash";
import type { VoiceEntry } from "../../src/shared/types";
import {
  configFile,
  fileExists,
  makeProject,
  readFile,
  removeProjects,
  writeFile,
} from "../helpers/project";

/**
 * extract makes the manifest and the catalogs match the code: new
 * messages are added, dead ones are pruned everywhere, and a scoped run
 * never touches what it did not scan.
 */

afterEach(removeProjects);

const HEADER = 'import { Trans, t, msg } from "glotforge";\n';

/** A source file: the import, then one statement per line. */
const source = (...lines: string[]) => HEADER + lines.join("\n") + "\n";
const trans = (text: string, attrs = "") =>
  `export const C${Math.abs(hashCode(text + attrs))} = () => <Trans${attrs}>${text}</Trans>;`;

function hashCode(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return h;
}

function project(
  files: Record<string, string>,
  config: unknown = { locales: ["es-ES", "fr-FR"] },
) {
  const dir = makeProject({ ...configFile(config), ...files });
  return { dir, config: loadConfig(dir) };
}

const SAVE = hashMessage("Save");
const POST = hashMessage("Post", "verb");

describe("runExtract", () => {
  it("writes every message to the manifest with where it appears", () => {
    const { dir, config } = project({
      "src/a.tsx": source(trans("Save"), trans("Post", ' context="verb"')),
      "src/b.ts": source("export const b = t`Save`;"),
    });
    const summary = runExtract(config, dir);

    expect(summary.filesScanned).toBe(2);
    expect(summary.totalMessages).toBe(2);
    expect([...summary.added].sort()).toEqual([SAVE, POST].sort());
    expect(summary.removed).toEqual([]);
    expect(summary.missingPerLocale).toEqual({ "es-ES": 2, "fr-FR": 2 });
    expect(summary.scoped).toBe(false);
    expect(summary.diagnostics).toEqual([]);

    const manifest = readManifest(config, dir);
    expect(Object.keys(manifest).sort()).toEqual([SAVE, POST].sort());
    // The same text in two files is one entry with two origins.
    expect(manifest[SAVE].message).toBe("Save");
    expect(manifest[SAVE].origins).toEqual(["src/a.tsx:2", "src/b.ts:2"]);
    expect(manifest[POST]).toEqual({
      message: "Post",
      context: "verb",
      origins: ["src/a.tsx:3"],
    });
  });

  it("reports nothing new on a second run over the same code", () => {
    const { dir, config } = project({ "src/a.tsx": source(trans("Save")) });
    runExtract(config, dir);
    const before = readManifest(config, dir);
    const summary = runExtract(config, dir);
    expect(summary.added).toEqual([]);
    expect(summary.removed).toEqual([]);
    expect(readManifest(config, dir)).toEqual(before);
  });

  it("prunes a message that left the code from the manifest and every catalog", () => {
    const { dir, config } = project({
      "src/a.tsx": source(trans("Save"), trans("Cancel")),
    });
    runExtract(config, dir);
    const CANCEL = hashMessage("Cancel");
    writeCatalog(config, dir, "es-ES", {
      [SAVE]: "Guardar",
      [CANCEL]: "Cancelar",
    });
    writeCatalog(config, dir, "fr-FR", {
      [SAVE]: "Enregistrer",
      [CANCEL]: "Annuler",
    });

    // "Save" becomes "Save all"; "Cancel" stays.
    writeFile(dir, "src/a.tsx", source(trans("Save all"), trans("Cancel")));
    const summary = runExtract(config, dir);
    const SAVE_ALL = hashMessage("Save all");

    expect(summary.added).toEqual([SAVE_ALL]);
    expect(summary.removed).toEqual([SAVE]);
    expect(summary.missingPerLocale).toEqual({ "es-ES": 1, "fr-FR": 1 });
    expect(Object.keys(readManifest(config, dir)).sort()).toEqual(
      [SAVE_ALL, CANCEL].sort(),
    );
    expect(readCatalog(config, dir, "es-ES")).toEqual({ [CANCEL]: "Cancelar" });
    expect(readCatalog(config, dir, "fr-FR")).toEqual({ [CANCEL]: "Annuler" });
  });

  it("prunes catalog entries that have no message at all", () => {
    const { dir, config } = project({ "src/a.tsx": source(trans("Save")) });
    writeCatalog(config, dir, "es-ES", {
      [SAVE]: "Guardar",
      stale123: "Viejo",
    });
    runExtract(config, dir);
    expect(readCatalog(config, dir, "es-ES")).toEqual({ [SAVE]: "Guardar" });
  });

  it("reports extractor warnings with their file and line", () => {
    const { dir, config } = project({
      "src/a.tsx": source("export const A = () => <Trans></Trans>;"),
    });
    expect(runExtract(config, dir).diagnostics).toEqual([
      { file: "src/a.tsx", line: 2, problem: "empty <Trans>" },
    ]);
  });
});

describe("the order of origins", () => {
  it("is by file, then by line as a number", () => {
    const filler = Array.from(
      { length: 6 },
      (_unused, n) => `export const filler${n} = ${n};`,
    );
    const { dir, config } = project({
      // Listed out of order on purpose.
      "src/b.tsx": source("export const b = t`Save`;"),
      "src/a/x.tsx": source("export const x = t`Save`;"),
      "src/a.tsx": source(
        "export const s2 = t`Save`;",
        ...filler,
        "export const s9 = t`Save`;",
        "export const s10 = t`Save`;",
      ),
    });
    runExtract(config, dir);
    expect(readManifest(config, dir)[SAVE].origins).toEqual([
      "src/a.tsx:2",
      "src/a.tsx:9",
      "src/a.tsx:10",
      "src/a/x.tsx:2",
      "src/b.tsx:2",
    ]);
  });

  it("is the same after a scoped run as after a full one", () => {
    const { dir, config } = project({
      "src/a/one.tsx": source(trans("One"), trans("Shared")),
      "src/b/two.tsx": source(trans("Two"), trans("Shared")),
      "src/c/three.tsx": source(trans("Shared"), trans("Three")),
    });
    runExtract(config, dir);
    const full = readFile(dir, "i18n/messages.json");

    // Nothing in the code changes; only how extract is run.
    runExtract(config, dir, { include: ["src/a/**"] });
    expect(readFile(dir, "i18n/messages.json")).toBe(full);
    runExtract(config, dir, { include: ["src/c/**"] });
    expect(readFile(dir, "i18n/messages.json")).toBe(full);
    runExtract(config, dir, { exclude: ["src/b/**"] });
    expect(readFile(dir, "i18n/messages.json")).toBe(full);
    runExtract(config, dir);
    expect(readFile(dir, "i18n/messages.json")).toBe(full);
  });
});

describe("which files are scanned", () => {
  it("skips dependencies, build output and dot-folders even when a glob would match them", () => {
    const skipped = source(trans("Skipped"));
    const { dir, config } = project(
      {
        "src/ok.tsx": source(trans("Kept")),
        "src/notes.md": "Not source.",
        "src/.cache/x.tsx": skipped,
        "node_modules/pkg/x.tsx": skipped,
        "dist/x.tsx": skipped,
        "build/x.tsx": skipped,
        "out/x.tsx": skipped,
        "coverage/x.tsx": skipped,
        ".next/x.tsx": skipped,
      },
      { locales: ["es-ES"], include: ["**/*.tsx"] },
    );
    const summary = runExtract(config, dir);
    expect(summary.filesScanned).toBe(1);
    expect(
      Object.values(readManifest(config, dir)).map((entry) => entry.message),
    ).toEqual(["Kept"]);
  });

  it("honours the config's exclude without treating the run as scoped", () => {
    const { dir, config } = project(
      {
        "src/a.tsx": source(trans("Kept")),
        "src/legacy/old.tsx": source(trans("Skipped")),
      },
      { locales: ["es-ES"], exclude: ["src/legacy/**"] },
    );
    const summary = runExtract(config, dir);
    expect(summary.scoped).toBe(false);
    expect(
      Object.values(readManifest(config, dir)).map((entry) => entry.message),
    ).toEqual(["Kept"]);
  });
});

describe("a scoped run", () => {
  const ONE = hashMessage("One");
  const TWO = hashMessage("Two");
  const SHARED = hashMessage("Shared");
  const ONE_MORE = hashMessage("One more");

  function scopedProject() {
    const made = project({
      "src/a/one.tsx": source(trans("One"), trans("Shared")),
      "src/b/two.tsx": source(trans("Two"), trans("Shared")),
    });
    runExtract(made.config, made.dir);
    writeCatalog(made.config, made.dir, "es-ES", {
      [ONE]: "Uno",
      [TWO]: "Dos",
      [SHARED]: "Compartido",
    });
    // Both files change, but only src/a is scanned afterwards.
    writeFile(made.dir, "src/a/one.tsx", source(trans("One more")));
    writeFile(made.dir, "src/b/two.tsx", source("export const nothing = 1;"));
    return made;
  }

  it("prunes only messages whose every origin it scanned", () => {
    const { dir, config } = scopedProject();
    const summary = runExtract(config, dir, { include: ["src/a/**"] });

    expect(summary.scoped).toBe(true);
    expect(summary.filesScanned).toBe(1);
    expect(summary.added).toEqual([ONE_MORE]);
    expect(summary.removed).toEqual([ONE]);

    const manifest = readManifest(config, dir);
    expect(Object.keys(manifest).sort()).toEqual(
      [TWO, SHARED, ONE_MORE].sort(),
    );
    // "Two" was removed from a file this run did not scan, so it stays.
    expect(manifest[TWO].origins).toEqual(["src/b/two.tsx:2"]);
    // "Shared" lost its origin in the scanned file and keeps the other.
    expect(manifest[SHARED].origins).toEqual(["src/b/two.tsx:3"]);
  });

  it("keeps the translations of what it did not scan", () => {
    const { dir, config } = scopedProject();
    runExtract(config, dir, { include: ["src/a/**"] });
    expect(readCatalog(config, dir, "es-ES")).toEqual({
      [TWO]: "Dos",
      [SHARED]: "Compartido",
    });
  });

  it("treats --exclude the same way", () => {
    const { dir, config } = scopedProject();
    const summary = runExtract(config, dir, { exclude: ["src/b/**"] });
    expect(summary.scoped).toBe(true);
    expect(Object.keys(readManifest(config, dir)).sort()).toEqual(
      [TWO, SHARED, ONE_MORE].sort(),
    );
  });

  it("is undone by a full run, which prunes what the code no longer has", () => {
    const { dir, config } = scopedProject();
    runExtract(config, dir, { include: ["src/a/**"] });
    runExtract(config, dir);
    expect(Object.keys(readManifest(config, dir))).toEqual([ONE_MORE]);
    expect(readCatalog(config, dir, "es-ES")).toEqual({});
  });
});

describe("voice markers", () => {
  const WELCOME = hashMessage("Welcome.");

  it("records a key, or true for a marker without one", () => {
    const { dir, config } = project({
      "src/a.tsx": source(
        trans("Welcome.", ' voice="intro"'),
        trans("Thank you.", " voice"),
      ),
    });
    runExtract(config, dir);
    const manifest = readManifest(config, dir);
    expect(manifest[WELCOME].voice).toBe("intro");
    expect(manifest[hashMessage("Thank you.")].voice).toBe(true);
  });

  it("lets a key win over a bare marker on the same text, in either order", () => {
    const bareFirst = project({
      "src/a.tsx": source(
        trans("Welcome.", " voice"),
        trans("Welcome.", ' voice="intro"'),
      ),
    });
    runExtract(bareFirst.config, bareFirst.dir);
    expect(readManifest(bareFirst.config, bareFirst.dir)[WELCOME].voice).toBe(
      "intro",
    );

    const keyFirst = project({
      "src/a.tsx": source(
        trans("Welcome.", ' voice="intro"'),
        trans("Welcome.", " voice"),
      ),
    });
    runExtract(keyFirst.config, keyFirst.dir);
    expect(readManifest(keyFirst.config, keyFirst.dir)[WELCOME].voice).toBe(
      "intro",
    );
  });

  it("keeps the marker when the same text also appears unvoiced", () => {
    const { dir, config } = project({
      "src/a.tsx": source(
        trans("Welcome."),
        trans("Welcome.", ' voice="intro"'),
        trans("Welcome."),
      ),
    });
    runExtract(config, dir);
    expect(readManifest(config, dir)[WELCOME].voice).toBe("intro");
  });

  it("stops when two messages share a key", () => {
    const { dir, config } = project({
      "src/a.tsx": source(
        trans("Welcome.", ' voice="intro"'),
        trans("Hello there.", ' voice="intro"'),
      ),
    });
    expect(() => runExtract(config, dir)).toThrow(
      /voice key "intro" is used by two different messages/,
    );
  });

  it("stops when one message carries two keys", () => {
    const { dir, config } = project({
      "src/a.tsx": source(
        trans("Welcome.", ' voice="a"'),
        trans("Welcome.", ' voice="b"'),
      ),
    });
    expect(() => runExtract(config, dir)).toThrow(
      /carries two voice keys \("a" and "b"\)/,
    );
  });
});

describe("audio catalogs", () => {
  const WELCOME = hashMessage("Welcome.");
  const OLD = hashMessage("Old line.");
  const GONE = hashMessage("Gone.");
  const voiceConfig = {
    locales: ["es-ES"],
    voice: { voices: { "en-US": "en-US-Neural2-F" } },
  };

  const clip = (hash: string) => `en-US/${hash}-default-0.mp3`;
  const entry = (hash: string, text: string): Record<string, VoiceEntry> => ({
    default: {
      voice: "en-US-Neural2-F",
      format: "MP3",
      speakingRate: 1,
      timing: "sentence",
      clips: [{ file: clip(hash), text, durationMs: 1000 }],
    },
  });

  it("drops the audio of messages that are gone or no longer voiced, files included", () => {
    const { dir, config } = project(
      {
        "src/a.tsx": source(
          trans("Welcome.", ' voice="intro"'),
          trans("Old line."),
        ),
        [`public/audio/i18n/${clip(WELCOME)}`]: "audio",
        [`public/audio/i18n/${clip(OLD)}`]: "audio",
        [`public/audio/i18n/${clip(GONE)}`]: "audio",
      },
      voiceConfig,
    );
    writeVoiceManifest(config, dir, "en-US", {
      variants: ["default"],
      keys: { intro: WELCOME, old: OLD, gone: GONE },
      entries: {
        [WELCOME]: entry(WELCOME, "Welcome."),
        [OLD]: entry(OLD, "Old line."),
        [GONE]: entry(GONE, "Gone."),
      },
    });

    runExtract(config, dir);

    const after = readVoiceManifest(config, dir, "en-US");
    expect(Object.keys(after.entries)).toEqual([WELCOME]);
    expect(after.keys).toEqual({ intro: WELCOME });
    expect(fileExists(dir, `public/audio/i18n/${clip(WELCOME)}`)).toBe(true);
    expect(fileExists(dir, `public/audio/i18n/${clip(OLD)}`)).toBe(false);
    expect(fileExists(dir, `public/audio/i18n/${clip(GONE)}`)).toBe(false);
  });

  it("follows a renamed key without touching the audio", () => {
    const { dir, config } = project(
      {
        "src/a.tsx": source(trans("Welcome.", ' voice="welcome"')),
        [`public/audio/i18n/${clip(WELCOME)}`]: "audio",
      },
      voiceConfig,
    );
    writeVoiceManifest(config, dir, "en-US", {
      variants: ["default"],
      keys: { intro: WELCOME },
      entries: { [WELCOME]: entry(WELCOME, "Welcome.") },
    });

    runExtract(config, dir);

    const after = readVoiceManifest(config, dir, "en-US");
    expect(after.keys).toEqual({ welcome: WELCOME });
    expect(after.entries[WELCOME]).toEqual(entry(WELCOME, "Welcome."));
    expect(fileExists(dir, `public/audio/i18n/${clip(WELCOME)}`)).toBe(true);
  });
});
