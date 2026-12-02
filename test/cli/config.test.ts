import fs from "fs";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/cli/config";
import { SENTENCE_TITLES } from "../../src/shared/speech";
import { configFile, makeProject, removeProjects } from "../helpers/project";

/**
 * loadConfig turns i18n.config.json into the settings every command runs
 * on: defaults filled in, voices normalized, and mistakes refused with a
 * message that names the setting.
 */

afterEach(removeProjects);

function load(config: unknown) {
  return loadConfig(makeProject(configFile(config)));
}

/** The resolved voice section for a config with these voice settings. */
function voice(settings: Record<string, unknown>) {
  return load({ locales: ["es-ES"], voice: settings }).voice;
}

describe("the config options page", () => {
  it("lists every option the config has", () => {
    const page = fs.readFileSync(
      path.join(process.cwd(), "docs", "config.md"),
      "utf8",
    );
    const config = load({ locales: ["es-ES"] });
    const options = [
      ...Object.keys(config),
      ...Object.keys(config.translation),
      ...Object.keys(config.voice),
    ];
    // An option added to the config and not to the page shows up here. The
    // name opens a table row, however the table's columns are padded.
    const listed = (name: string) =>
      new RegExp(`^\\|\\s*\`${name}\`\\s*\\|`, "m").test(page);
    expect(options.filter((name) => !listed(name))).toEqual([]);
  });
});

describe("loadConfig", () => {
  it("fills in every default", () => {
    expect(load({ locales: ["es-ES", "fr-FR"] })).toEqual({
      locales: ["es-ES", "fr-FR"],
      sourceLocale: "en-US",
      include: ["src/**/*.{ts,tsx,js,jsx}"],
      exclude: [],
      catalogDir: "i18n",
      attributes: [
        "placeholder",
        "aria-label",
        "aria-description",
        "aria-roledescription",
        "aria-valuetext",
        "title",
        "alt",
        "label",
      ],
      translation: {
        model: "claude-opus-5-5",
        thinking: true,
        effort: "",
        overrides: {},
        providers: {},
        models: {},
        batchSize: 20,
        appContext: "",
        glossary: {},
        maxTokens: 16000,
        concurrency: 3,
      },
      voice: {
        voices: {},
        model: "",
        api: "text-to-speech",
        style: "",
        styles: {},
        location: "global",
        endpoint: "",
        mp3Bitrate: 64,
        tokenPricing: {},
        audioTokensPerSecond: 25,
        storage: { type: "local" },
        fileNames: "stable",
        project: "",
        credentialsEnv: "GOOGLE_APPLICATION_CREDENTIALS",
        apiKeyEnv: "GOOGLE_TTS_KEY",
        format: "MP3",
        speakingRate: 1,
        clips: "sentence",
        titles: [...SENTENCE_TITLES],
        audioDir: "public/audio/i18n",
        wordTiming: "auto",
        sttRegion: "us-central1",
        sttModel: "chirp_2",
        pricing: {},
        sttPerMinuteUsd: 0.016,
        concurrency: 3,
      },
    });
  });

  it("leaves the source locale out of the locales to translate into", () => {
    expect(load({ locales: ["en-US", "es-ES", "fr-FR"] }).locales).toEqual([
      "es-ES",
      "fr-FR",
    ]);
    const french = load({ locales: ["en-US", "fr-FR"], sourceLocale: "fr-FR" });
    expect(french.sourceLocale).toBe("fr-FR");
    expect(french.locales).toEqual(["en-US"]);
  });

  it("keeps what the config sets", () => {
    const config = load({
      locales: ["es-ES"],
      include: ["app/**/*.tsx"],
      exclude: ["app/legacy/**"],
      catalogDir: "locales",
      attributes: ["placeholder"],
      translation: {
        model: "openai:gpt-5.2",
        thinking: false,
        effort: "high",
        batchSize: 5,
        appContext: "Acme Dashboard.",
        glossary: { book: "record a transaction, never a publication" },
        overrides: { "es-ES": { thinking: true } },
      },
    });
    expect(config.include).toEqual(["app/**/*.tsx"]);
    expect(config.exclude).toEqual(["app/legacy/**"]);
    expect(config.catalogDir).toBe("locales");
    expect(config.attributes).toEqual(["placeholder"]);
    expect(config.translation.model).toBe("openai:gpt-5.2");
    expect(config.translation.thinking).toBe(false);
    expect(config.translation.effort).toBe("high");
    expect(config.translation.batchSize).toBe(5);
    expect(config.translation.appContext).toBe("Acme Dashboard.");
    expect(config.translation.glossary).toEqual({
      book: "record a transaction, never a publication",
    });
    expect(config.translation.overrides).toEqual({
      "es-ES": { thinking: true },
    });
  });

  it("says how to start when there is no config file", () => {
    expect(() => loadConfig(makeProject())).toThrow(
      /i18n\.config\.json not found in .* run "glotforge init" to create one/,
    );
  });

  it("refuses a config that is not valid JSON", () => {
    const dir = makeProject({ "i18n.config.json": "{ locales: [" });
    expect(() => loadConfig(dir)).toThrow(
      /i18n\.config\.json is not valid JSON/,
    );
  });

  it("refuses a config with no locales", () => {
    const expected =
      'i18n.config.json must declare a non-empty "locales" array.';
    expect(() => load({})).toThrow(expected);
    expect(() => load({ locales: [] })).toThrow(expected);
    expect(() => load({ locales: "es-ES" })).toThrow(expected);
  });
});

describe("voices", () => {
  it("makes a plain voice name the default variant", () => {
    expect(
      voice({ voices: { "en-US": "en-US-Chirp3-HD-Aoede" } }).voices,
    ).toEqual({
      "en-US": {
        default: {
          voice: "en-US-Chirp3-HD-Aoede",
          model: "",
          style: "",
          api: "text-to-speech",
        },
      },
    });
  });

  it("keeps named variants in the order they are written", () => {
    const resolved = voice({
      voices: {
        "en-US": {
          narrator: "en-US-Neural2-F",
          child: "en-US-Neural2-A",
          alt: "x",
        },
      },
    });
    expect(Object.keys(resolved.voices["en-US"])).toEqual([
      "narrator",
      "child",
      "alt",
    ]);
  });

  it("gives a locale with an empty voice no audio", () => {
    const resolved = voice({
      voices: { "en-US": "  ", "es-ES": {}, "fr-FR": "fr-FR-Neural2-A" },
    });
    expect(Object.keys(resolved.voices)).toEqual(["fr-FR"]);
  });

  it("trims voice names", () => {
    expect(
      voice({ voices: { "en-US": "  en-US-Neural2-F  " } }).voices["en-US"]
        .default.voice,
    ).toBe("en-US-Neural2-F");
  });

  it("applies a speech model and its style to every voice", () => {
    const resolved = voice({
      model: "gemini-3.8-flash-tts",
      style: "  A warm, clear narrator.  ",
      voices: { "en-US": { female: "Kore", male: "Charon" } },
    });
    expect(resolved.api).toBe("generate-content");
    expect(resolved.style).toBe("A warm, clear narrator.");
    expect(resolved.voices["en-US"]).toEqual({
      female: {
        voice: "Kore",
        model: "gemini-3.8-flash-tts",
        style: "A warm, clear narrator.",
        api: "generate-content",
      },
      male: {
        voice: "Charon",
        model: "gemini-3.8-flash-tts",
        style: "A warm, clear narrator.",
        api: "generate-content",
      },
    });
  });

  it("lets a locale's style replace the voice-wide one, and a variant's replace both", () => {
    const resolved = voice({
      model: "gemini-3.8-flash-tts",
      style: "Warm.",
      styles: { "pt-PT": "European Portuguese.", "yo-NG": "Yoruba." },
      voices: {
        "en-US": { female: "Kore" },
        "pt-PT": { female: "Kore" },
        "yo-NG": { female: { voice: "Kore", style: "Slow and clear." } },
      },
    });
    expect(resolved.voices["en-US"].female.style).toBe("Warm.");
    expect(resolved.voices["pt-PT"].female.style).toBe("European Portuguese.");
    expect(resolved.voices["yo-NG"].female.style).toBe("Slow and clear.");
  });

  it("lets one variant go back to a voice family or use another model", () => {
    const resolved = voice({
      model: "gemini-3.8-flash-tts",
      style: "Warm.",
      voices: {
        "de-DE": {
          family: { voice: "de-DE-Neural2-F", model: "" },
          other: { voice: "Kore", model: "another-tts" },
        },
      },
    });
    expect(resolved.voices["de-DE"].family).toEqual({
      voice: "de-DE-Neural2-F",
      model: "",
      style: "",
      api: "text-to-speech",
    });
    expect(resolved.voices["de-DE"].other).toEqual({
      voice: "Kore",
      model: "another-tts",
      style: "Warm.",
      api: "generate-content",
    });
  });

  it("drops the style for voice families, which take none", () => {
    const resolved = voice({
      style: "Warm.",
      voices: { "en-US": "en-US-Neural2-F" },
    });
    expect(resolved.voices["en-US"].default.style).toBe("");
  });

  it("sends a model through Cloud Text-to-Speech when the API says so", () => {
    const voiceWide = voice({
      model: "some-tts",
      api: "text-to-speech",
      voices: { "en-US": "Kore" },
    });
    expect(voiceWide.api).toBe("text-to-speech");
    expect(voiceWide.voices["en-US"].default.api).toBe("text-to-speech");

    const oneVariant = voice({
      model: "some-tts",
      voices: {
        "en-US": { a: "Kore", b: { voice: "Puck", api: "text-to-speech" } },
      },
    });
    expect(oneVariant.voices["en-US"].a.api).toBe("generate-content");
    expect(oneVariant.voices["en-US"].b.api).toBe("text-to-speech");
  });

  it("tidies the location and endpoint", () => {
    expect(voice({ location: "  " }).location).toBe("global");
    expect(voice({ location: " us-central1 " }).location).toBe("us-central1");
    expect(voice({ endpoint: "https://speech.example.com/" }).endpoint).toBe(
      "speech.example.com",
    );
  });
});

describe("voice storage", () => {
  it("keeps clips locally with stable names by default", () => {
    const resolved = voice({});
    expect(resolved.storage).toEqual({ type: "local" });
    expect(resolved.fileNames).toBe("stable");
    expect(voice({ storage: { type: "local" } }).storage).toEqual({
      type: "local",
    });
  });

  it("normalizes a bucket and fingerprints its file names", () => {
    const resolved = voice({
      storage: { type: "gcs", bucket: " gs://my-audio/ ", prefix: "/i18n/" },
    });
    expect(resolved.storage).toEqual({
      type: "gcs",
      bucket: "my-audio",
      prefix: "i18n",
      cacheControl: "private, max-age=31536000, immutable",
    });
    expect(resolved.fileNames).toBe("fingerprint");
  });

  it("keeps a bucket's own settings", () => {
    const resolved = voice({
      storage: {
        type: "gcs",
        bucket: "my-audio",
        cacheControl: "public, max-age=60",
      },
      fileNames: "stable",
    });
    expect(resolved.storage).toEqual({
      type: "gcs",
      bucket: "my-audio",
      prefix: "",
      cacheControl: "public, max-age=60",
    });
    expect(resolved.fileNames).toBe("stable");
  });
});

describe("voice titles", () => {
  it("are the built-in ones by default", () => {
    expect(voice({}).titles).toEqual([...SENTENCE_TITLES]);
    expect(voice({}).titles).toContain("dr");
  });

  it("adds a list to the built-in ones", () => {
    expect(voice({ titles: ["Lic", "Mtro"] }).titles).toEqual([
      ...SENTENCE_TITLES,
      "lic",
      "mtro",
    ]);
  });

  it("tidies what it is given: full stops, capitals, spaces and repeats", () => {
    expect(
      voice({ titles: ["Lic.", " MTRO ", "lic", "Dr", "DR."] }).titles,
    ).toEqual([...SENTENCE_TITLES, "lic", "mtro"]);
  });

  it("uses only the given titles with the only form", () => {
    expect(voice({ titles: { only: ["Dr.", "Lic", "lic"] } }).titles).toEqual([
      "dr",
      "lic",
    ]);
  });

  it("accepts titles in other scripts", () => {
    expect(voice({ titles: { only: ["Доц", "Δρ"] } }).titles).toEqual([
      "доц",
      "δρ",
    ]);
  });

  it("turns the joining off with false, or with an empty only list", () => {
    expect(voice({ titles: false }).titles).toEqual([]);
    expect(voice({ titles: { only: [] } }).titles).toEqual([]);
  });

  it("keeps the built-in ones for an empty list", () => {
    expect(voice({ titles: [] }).titles).toEqual([...SENTENCE_TITLES]);
  });
});

describe("voice settings that are refused", () => {
  it.each([
    [
      { titles: "Dr" },
      'voice.titles must be a list of titles, { "only": [...] }, or false',
    ],
    [
      { titles: true },
      'voice.titles must be a list of titles, { "only": [...] }, or false',
    ],
    [
      { titles: {} },
      'voice.titles must be a list of titles, { "only": [...] }, or false',
    ],
    [
      { titles: null },
      'voice.titles must be a list of titles, { "only": [...] }, or false',
    ],
    [{ titles: [5] }, "voice.titles holds 5, which is not a title"],
    [{ titles: [""] }, 'voice.titles holds "", which is not a title'],
    [
      { titles: ["Sig.ra"] },
      'voice.titles holds "Sig.ra", which is not a title',
    ],
    [{ titles: ["Dr Jr"] }, 'voice.titles holds "Dr Jr", which is not a title'],
    [{ titles: { only: "Dr" } }, "voice.titles.only must be a list of titles"],
    [
      { titles: { only: ["Dr", 7] } },
      "voice.titles.only holds 7, which is not a title",
    ],
    [{ format: "OGG" }, 'voice.format must be "MP3" or "LINEAR16"'],
    [
      { wordTiming: "exact" },
      "voice.wordTiming must be auto, marks, align or none",
    ],
    [{ clips: "word" }, 'voice.clips must be "sentence" or "message"'],
    [{ speakingRate: 3 }, "voice.speakingRate must be between 0.25 and 2"],
    [{ speakingRate: 0.1 }, "voice.speakingRate must be between 0.25 and 2"],
    [{ speakingRate: "fast" }, "voice.speakingRate must be between 0.25 and 2"],
    [
      { api: "rest" },
      'voice.api must be "text-to-speech" or "generate-content"',
    ],
    [{ styles: { "pt-PT": 5 } }, "voice.styles.pt-PT must be a string"],
    [
      { mp3Bitrate: 100 },
      "voice.mp3Bitrate must be one of 32, 48, 64, 80, 96, 112, 128, 160",
    ],
    [
      { audioTokensPerSecond: 0 },
      "voice.audioTokensPerSecond must be a positive number",
    ],
    [
      { tokenPricing: { "some-tts": { input: 1 } } },
      'voice.tokenPricing.some-tts needs numeric "input" and "output" prices',
    ],
    [
      { storage: { type: "s3" } },
      'voice.storage.type must be "local" or "gcs"',
    ],
    [
      { storage: { type: "gcs" } },
      "voice.storage.bucket must be a bucket name",
    ],
    [
      { storage: { type: "gcs", bucket: "my/bucket" } },
      "voice.storage.bucket must be a bucket name",
    ],
    [
      { fileNames: "random" },
      'voice.fileNames must be "stable" or "fingerprint"',
    ],
    [
      { voices: { "en-US": { "my voice": "en-US-Neural2-F" } } },
      'voice variant "my voice" for en-US must be a simple name',
    ],
    [
      { voices: { "en-US": { female: {} } } },
      'voice variant "female" for en-US needs a voice name',
    ],
    [
      { voices: { "en-US": { female: "" } } },
      'voice variant "female" for en-US needs a voice name',
    ],
    [
      {
        model: "some-tts",
        voices: { "en-US": { female: { voice: "Kore", api: "rest" } } },
      },
      'voice variant "female" for en-US: api must be "text-to-speech" or "generate-content"',
    ],
    [
      { api: "generate-content", voices: { "en-US": "Kore" } },
      'voice variant "default" for en-US uses the "generate-content" API, which needs a model',
    ],
  ])("refuses %j", (settings, message) => {
    expect(() => voice(settings)).toThrow(message);
  });
});
