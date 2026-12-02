import { afterEach, describe, expect, it, vi } from "vitest";
import { writeCatalog, writeManifest } from "../../src/cli/catalog";
import { loadConfig } from "../../src/cli/config";
import {
  baseLanguageLabel,
  computeStatus,
  languageLabel,
  printStatus,
} from "../../src/cli/status";
import { writeVoiceManifest } from "../../src/cli/voice-catalog";
import type { VoiceEntry, VoiceTiming } from "../../src/shared/types";
import { configFile, makeProject, removeProjects } from "../helpers/project";

/**
 * status reads the committed files and reports what is translated and
 * voiced. It makes no request and changes nothing.
 */

afterEach(() => {
  removeProjects();
  vi.restoreAllMocks();
});

const entry = (timing: VoiceTiming): VoiceEntry => ({
  voice: "any",
  format: "MP3",
  speakingRate: 1,
  timing,
  clips: [],
});

/** Four messages, two of them voiced, with partial translations and audio. */
function sampleProject() {
  const dir = makeProject(
    configFile({
      locales: ["es-ES", "fr-FR"],
      voice: {
        voices: {
          "en-US": { female: "en-US-Neural2-F", male: "en-US-Neural2-D" },
          "es-ES": "es-ES-Neural2-A",
        },
      },
    }),
  );
  const config = loadConfig(dir);
  writeManifest(config, dir, {
    m1: { message: "Welcome.", origins: ["src/a.tsx:2"], voice: "intro" },
    m2: { message: "Thank you.", origins: ["src/a.tsx:3"], voice: true },
    m3: { message: "Save", origins: ["src/a.tsx:4"] },
    m4: { message: "Cancel", origins: ["src/a.tsx:5"] },
  });
  writeCatalog(config, dir, "es-ES", {
    m1: "Bienvenido.",
    m2: "Gracias.",
    m3: "Guardar",
  });
  writeVoiceManifest(config, dir, "en-US", {
    variants: ["female", "male"],
    keys: { intro: "m1" },
    entries: {
      m1: { female: entry("marks"), male: entry("sentence") },
      m2: { female: entry("align") },
      // Audio for a message that is not voiced any more is not counted.
      m3: { female: entry("marks") },
    },
  });
  return { dir, config };
}

describe("computeStatus", () => {
  it("counts translated and missing messages per locale", () => {
    const { dir, config } = sampleProject();
    const status = computeStatus(config, dir);
    expect(status.totalMessages).toBe(4);
    expect(status.locales).toEqual([
      {
        locale: "es-ES",
        language: languageLabel("es-ES"),
        translated: 3,
        missing: 1,
        percent: 75,
      },
      {
        locale: "fr-FR",
        language: languageLabel("fr-FR"),
        translated: 0,
        missing: 4,
        percent: 0,
      },
    ]);
  });

  it("counts audio per locale and variant, the source locale first", () => {
    const { dir, config } = sampleProject();
    const status = computeStatus(config, dir);
    expect(status.voicedMessages).toBe(2);
    expect(status.voice).toEqual([
      {
        locale: "en-US",
        variant: "female",
        language: languageLabel("en-US"),
        voice: "en-US-Neural2-F",
        generated: 2,
        wordTimed: 2,
        missing: 0,
      },
      {
        locale: "en-US",
        variant: "male",
        language: languageLabel("en-US"),
        voice: "en-US-Neural2-D",
        generated: 1,
        wordTimed: 0,
        missing: 1,
      },
      {
        locale: "es-ES",
        variant: "default",
        language: languageLabel("es-ES"),
        voice: "es-ES-Neural2-A",
        generated: 0,
        wordTimed: 0,
        missing: 2,
      },
    ]);
  });

  it("reports an empty project as complete", () => {
    const dir = makeProject(configFile({ locales: ["es-ES"] }));
    const status = computeStatus(loadConfig(dir), dir);
    expect(status.totalMessages).toBe(0);
    expect(status.locales).toEqual([
      {
        locale: "es-ES",
        language: languageLabel("es-ES"),
        translated: 0,
        missing: 0,
        percent: 100,
      },
    ]);
    expect(status.voicedMessages).toBe(0);
    expect(status.voice).toEqual([]);
  });

  it("names a speech model beside its voice", () => {
    const dir = makeProject(
      configFile({
        locales: ["es-ES"],
        voice: { model: "gemini-3.8-flash-tts", voices: { "en-US": "Kore" } },
      }),
    );
    const status = computeStatus(loadConfig(dir), dir);
    expect(status.voice.map((row) => row.voice)).toEqual([
      "Kore (gemini-3.8-flash-tts)",
    ]);
  });
});

describe("languageLabel", () => {
  it("gives a readable name for a locale", () => {
    expect(languageLabel("es-ES")).toMatch(/Spanish/);
    expect(languageLabel("ja-JP")).toMatch(/Japanese/);
  });
});

describe("baseLanguageLabel", () => {
  it("names the language without its region or script", () => {
    expect(baseLanguageLabel("en-US")).toBe("English");
    expect(baseLanguageLabel("en-GB")).toBe("English");
    expect(baseLanguageLabel("fr-FR")).toBe("French");
    expect(baseLanguageLabel("pt-BR")).toBe("Portuguese");
    expect(baseLanguageLabel("zh-Hant-TW")).toBe("Chinese");
    expect(baseLanguageLabel("ja")).toBe("Japanese");
  });

  it("gives back what it was handed when that is not a language", () => {
    expect(baseLanguageLabel("")).toBe("");
    expect(baseLanguageLabel("not a locale")).toBe("not a locale");
  });
});

describe("printStatus", () => {
  function printed(run: () => void): string[] {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    run();
    return log.mock.calls.map((call) => String(call[0]));
  }

  it("prints a line per locale and per voice", () => {
    const { dir, config } = sampleProject();
    const status = computeStatus(config, dir);
    const lines = printed(() => printStatus(status));
    const line = (text: string) =>
      lines.find((candidate) => candidate.includes(text)) ?? "";

    expect(lines[0]).toContain("4 messages in the manifest");
    expect(line("es-ES  ")).toContain(" 75%  3/4 translated, 1 missing");
    expect(line("es-ES  ")).toContain("█".repeat(15) + "░".repeat(5));
    expect(line("fr-FR")).toContain("  0%  0/4 translated, 4 missing");
    expect(line("2 voiced messages")).not.toBe("");
    expect(line("en-US / female")).toContain("100%  2/2 voiced, word-timed");
    expect(line("en-US / male")).toContain(
      " 50%  1/2 voiced, 1 sentence-timed only, 1 missing",
    );
    expect(line("0/2 voiced")).toContain("  0%  0/2 voiced, 2 missing");
  });

  it("says when messages are voiced but no voice is configured", () => {
    const dir = makeProject(configFile({ locales: ["es-ES"] }));
    const config = loadConfig(dir);
    writeManifest(config, dir, {
      m1: { message: "Welcome.", origins: ["src/a.tsx:2"], voice: "intro" },
    });
    const status = computeStatus(config, dir);
    const lines = printed(() => printStatus(status));
    expect(lines.some((line) => line.includes("no voices configured"))).toBe(
      true,
    );
  });
});
