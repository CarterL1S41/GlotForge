import fs from "fs";
import path from "path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { wavFromPcm } from "../../src/cli/audio";
import { writeCatalog, writeManifest } from "../../src/cli/catalog";
import { audioFingerprint } from "../../src/cli/clip-store";
import { loadConfig } from "../../src/cli/config";
import { runVoice, type VoiceOptions } from "../../src/cli/voice";
import { readVoiceManifest } from "../../src/cli/voice-catalog";
import { splitSentences } from "../../src/shared/speech";
import type { Manifest, VoiceEntry } from "../../src/shared/types";
import {
  answerSignIn,
  mp3Ms,
  mp3Of,
  testServiceAccount,
} from "../helpers/google";
import {
  clearRequests,
  installNetwork,
  json,
  requests,
  requestsTo,
  resetNetwork,
  respond,
  restoreNetwork,
  type RecordedRequest,
} from "../helpers/network";
import {
  configFile,
  fileExists,
  makeProject,
  removeProjects,
  writeFile,
} from "../helpers/project";

/**
 * voice is the other command that spends money. These tests run it for
 * real against a throwaway project, with stand-ins answering for
 * Text-to-Speech, the speech model, Speech-to-Text and the bucket. They
 * check what is asked for, what is written, and what is left alone.
 */

// What the confirmation prompt is answered with.
const prompt = vi.hoisted(() => ({ answer: "y", asked: [] as string[] }));

vi.mock("readline", () => {
  const createInterface = () => ({
    question(question: string, callback: (answer: string) => void) {
      prompt.asked.push(question);
      callback(prompt.answer);
    },
    close() {},
  });
  return { default: { createInterface }, createInterface };
});

beforeAll(installNetwork);
afterAll(restoreNetwork);

let logs: string[] = [];

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
  vi.stubEnv("GLOTFORGE_TEST_KEY", "key-123");
});

afterEach(() => {
  resetNetwork();
  removeProjects();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
  prompt.answer = "y";
  prompt.asked.length = 0;
});

/* -------------------------------- project -------------------------------- */

const WELCOME = "Welcome to the training.";
const CLICK = "Click next to begin.";
const THANKS = "Thank you.";

const MANIFEST: Manifest = {
  h1: {
    message: `${WELCOME} ${CLICK}`,
    origins: ["src/a.tsx:2"],
    voice: "intro",
  },
  h2: { message: THANKS, origins: ["src/a.tsx:3"], voice: true },
  h3: { message: "Save", origins: ["src/a.tsx:4"] },
};

const SPANISH = {
  h1: "Bienvenido al curso. Haz clic en siguiente.",
  h2: "Gracias.",
  h3: "Guardar",
};

const NEURAL_EN = { "en-US": "en-US-Neural2-F" };
const CHIRP_EN = { "en-US": "en-US-Chirp3-HD-Aoede" };

interface Made {
  dir: string;
  config: ReturnType<typeof loadConfig>;
}

function configOf(voice: Record<string, unknown>) {
  return configFile({
    locales: ["es-ES"],
    voice: {
      credentialsEnv: "GLOTFORGE_TEST_SA",
      apiKeyEnv: "GLOTFORGE_TEST_KEY",
      project: "my-project",
      concurrency: 1,
      ...voice,
    },
  });
}

function project(
  voice: Record<string, unknown>,
  manifest: Manifest = MANIFEST,
  spanish: Record<string, string> = SPANISH,
): Made {
  const dir = makeProject(configOf(voice));
  const config = loadConfig(dir);
  writeManifest(config, dir, manifest);
  writeCatalog(config, dir, "es-ES", spanish);
  return { dir, config };
}

/** Change the voice settings of a project that already has files in it. */
function reconfigure(made: Made, voice: Record<string, unknown>): Made {
  writeFile(made.dir, "i18n.config.json", configOf(voice)["i18n.config.json"]);
  return { dir: made.dir, config: loadConfig(made.dir) };
}

/** Run the command with its output captured instead of printed. */
async function voiceRun(
  made: Made,
  options: VoiceOptions = { yes: true },
): Promise<void> {
  logs = [];
  vi.spyOn(console, "log").mockImplementation((line?: unknown) => {
    logs.push(String(line));
  });
  await runVoice(made.config, made.dir, options);
}

const logged = (fragment: string | RegExp) =>
  logs.some((line) =>
    typeof fragment === "string"
      ? line.includes(fragment)
      : fragment.test(line),
  );

/** The "locale/variant hash: reason" lines the command prints for entries that failed. */
const failures = () =>
  logs.filter((line) => /^\s+[a-z]{2}-[A-Z]{2}\/\S+ \S+: /.test(line));

/** A locale's generated audio for a message; undefined when there is none. */
const entryOf = (
  made: Made,
  locale: string,
  hash: string,
  variant = "default",
): VoiceEntry =>
  readVoiceManifest(made.config, made.dir, locale).entries[hash]?.[
    variant
  ] as VoiceEntry;

const clipPath = (file: string) => `public/audio/i18n/${file}`;
const clipBytes = (made: Made, file: string) =>
  fs.readFileSync(path.join(made.dir, "public/audio/i18n", file));

/* ------------------------------ Google stand-in ------------------------------ */

interface GoogleOptions {
  /** Whether the voice returns timepoints for SSML marks. Default true. */
  marks?: boolean;
  /** Refuse to synthesize this sentence. */
  failText?: string;
  /** Have Speech-to-Text reject the language. */
  rejectRecognition?: boolean;
  /** Extra frames on every clip, to make the audio differ from an earlier run. */
  extraFrames?: number;
}

/** Each word of a sentence in a 200 ms slot. */
const slot = (index: number) => (index * 200) / 1000;

/** A clip whose length depends on its text, so Speech-to-Text can tell clips apart. */
const framesFor = (sentence: string, extra = 0) => 40 + sentence.length + extra;

/**
 * Stand in for Text-to-Speech, the speech model and Speech-to-Text. The
 * recogniser "hears" exactly the words that were synthesized, which it
 * finds from the size of the audio it is sent.
 */
function google(options: GoogleOptions = {}) {
  const spoken: string[] = [];
  const textBySize = new Map<number, string>();
  let lastText = "";

  respond("texttospeech", (request) => {
    const body = request.body as {
      input: { text?: string; ssml?: string };
      audioConfig: { audioEncoding: string };
      enableTimePointing?: string[];
    };
    const sentence =
      body.input.text ?? (body.input.ssml ?? "").replace(/<[^>]+>/g, "");
    if (sentence === options.failText)
      return json({ error: { message: "Bad voice" } }, 400);
    spoken.push(sentence);
    lastText = sentence;
    const audio =
      body.audioConfig.audioEncoding === "LINEAR16"
        ? wavFromPcm({
            sampleRate: 24000,
            channels: 1,
            samples: new Int16Array(12000),
          })
        : mp3Of(framesFor(sentence, options.extraFrames));
    textBySize.set(audio.length, sentence);
    const answer: Record<string, unknown> = {
      audioContent: audio.toString("base64"),
    };
    if (body.enableTimePointing && options.marks !== false) {
      const count = (body.input.ssml ?? "").match(/<mark /g)?.length ?? 0;
      answer.timepoints = Array.from({ length: count }, (_unused, index) => ({
        markName: `w${index}`,
        timeSeconds: slot(index),
      }));
    }
    return json(answer);
  });

  respond("aiplatform", (request) => {
    const body = request.body as { contents: { parts: { text: string }[] }[] };
    const sentence = body.contents[0].parts[0].text;
    spoken.push(sentence);
    lastText = sentence;
    // Half a second of silence, as raw 16-bit audio at 24 kHz.
    return json({
      candidates: [
        {
          content: {
            parts: [
              {
                inlineData: {
                  mimeType: "audio/L16;rate=24000",
                  data: Buffer.alloc(24000).toString("base64"),
                },
              },
            ],
          },
        },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20 },
    });
  });

  respond("speech.googleapis.com", (request) => {
    if (options.rejectRecognition) {
      return json(
        { error: { message: "Language not supported by this model" } },
        400,
      );
    }
    const body = request.body as { content: string };
    const size = Buffer.from(body.content, "base64").length;
    const sentence = textBySize.get(size) ?? lastText;
    const words = sentence.split(/\s+/).map((word, index) => ({
      word: word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""),
      startOffset: `${slot(index)}s`,
      endOffset: `${slot(index + 1)}s`,
    }));
    return json({ results: [{ alternatives: [{ words }] }] });
  });

  return { spoken };
}

const synthesized = () => requestsTo("texttospeech");
const generated = () => requestsTo("aiplatform");
// The regional host: "texttospeech.googleapis.com" also ends in "speech.googleapis.com".
const recognized = () => requestsTo("-speech.googleapis.com");
const inputOf = (request: RecordedRequest) =>
  (request.body as { input: { text?: string; ssml?: string } }).input;

/** The words of "Welcome to the training." in their 200 ms slots. */
const WELCOME_WORDS = [
  { text: "Welcome", startMs: 0, endMs: 200 },
  { text: "to", startMs: 200, endMs: 400 },
  { text: "the", startMs: 400, endMs: 600 },
  { text: "training.", startMs: 600, endMs: 800 },
];

/* ---------------------------------- tests ---------------------------------- */

describe("before spending", () => {
  it("refuses to run with no voices configured", async () => {
    const made = project({});
    google();
    await expect(voiceRun(made)).rejects.toThrow(/no voices configured/);
    expect(requests).toHaveLength(0);
  });

  it("refuses a locale that has no voice", async () => {
    const made = project({ voices: NEURAL_EN });
    google();
    await expect(
      voiceRun(made, { yes: true, locales: ["es-ES"] }),
    ).rejects.toThrow(
      'locale "es-ES" has no voice in i18n.config.json (voice.voices)',
    );
  });

  it("says so when no message is marked for voice", async () => {
    const made = project({ voices: NEURAL_EN }, { h3: MANIFEST.h3 });
    google();
    await voiceRun(made);
    expect(logged("Nothing to voice")).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it("prints the plan and the estimate, and makes no request, with --dry-run", async () => {
    const made = project({
      voices: { ...NEURAL_EN, "es-ES": "es-ES-Neural2-A" },
    });
    google();
    await voiceRun(made, { dryRun: true });

    expect(requests).toHaveLength(0);
    expect(logged("Planned work:")).toBe(true);
    expect(logged(/en-US\s+2 messages \/\s+3 clips/)).toBe(true);
    expect(logged(/es-ES\s+2 messages \/\s+3 clips/)).toBe(true);
    expect(logged("en-US-Neural2-F, MP3, word timing: marks")).toBe(true);
    // 104 characters at $16 per million.
    expect(logged(/Estimate: 104 characters synthesized . \$0\.0017/)).toBe(
      true,
    );
    expect(fileExists(made.dir, "i18n/voice/en-US.json")).toBe(false);
    expect(fileExists(made.dir, "public/audio")).toBe(false);
    expect(prompt.asked).toHaveLength(0);
  });

  it("adds the alignment minutes to the estimate when words are aligned", async () => {
    const made = project({ voices: CHIRP_EN });
    google();
    await voiceRun(made, { dryRun: true });
    expect(logged("en-US-Chirp3-HD-Aoede, MP3, word timing: align")).toBe(true);
    // 54 characters at $30 per million, plus 3.6 s of recognition.
    expect(
      logged(
        /Estimate: 54 characters synthesized \+ ~1 min aligned . \$0\.0026/,
      ),
    ).toBe(true);
  });

  it("names a speech model it has no price for", async () => {
    const made = project({
      model: "unpriced-tts",
      voices: { "en-US": "Kore" },
    });
    google();
    await voiceRun(made, { dryRun: true });
    expect(logged("Kore (unpriced-tts), MP3, word timing: align")).toBe(true);
    expect(logged("unpriced-tts has no price on file")).toBe(true);
  });

  it("asks before it starts, and generates nothing when the answer is no", async () => {
    const made = project({ voices: NEURAL_EN });
    google();
    prompt.answer = "n";
    await voiceRun(made, {});
    expect(prompt.asked).toHaveLength(1);
    expect(requests).toHaveLength(0);
    expect(logged("nothing was generated or spent")).toBe(true);
    expect(fileExists(made.dir, "i18n/voice/en-US.json")).toBe(false);
  });

  it("goes ahead when the answer is yes", async () => {
    const made = project({ voices: NEURAL_EN });
    google();
    await voiceRun(made, {});
    expect(prompt.asked).toHaveLength(1);
    expect(synthesized()).toHaveLength(3);
  });
});

describe("generating", () => {
  it("makes one clip per sentence, in every voiced locale", async () => {
    const made = project({
      voices: { ...NEURAL_EN, "es-ES": "es-ES-Neural2-A" },
    });
    const { spoken } = google();
    await voiceRun(made);

    expect(spoken).toEqual([
      WELCOME,
      CLICK,
      THANKS,
      "Bienvenido al curso.",
      "Haz clic en siguiente.",
      "Gracias.",
    ]);
    for (const file of [
      "en-US/h1-default-0.mp3",
      "en-US/h1-default-1.mp3",
      "en-US/h2-default-0.mp3",
      "es-ES/h1-default-0.mp3",
      "es-ES/h1-default-1.mp3",
      "es-ES/h2-default-0.mp3",
    ]) {
      expect(fileExists(made.dir, clipPath(file))).toBe(true);
    }
    expect(
      logged(
        /Done: 4\/4 message voices generated . 104 characters . cost \$0\.0017/,
      ),
    ).toBe(true);
    expect(process.exitCode).toBeUndefined();
  });

  it("asks for each locale's own voice and language", async () => {
    const made = project({
      voices: { ...NEURAL_EN, "es-ES": "es-ES-Neural2-A" },
    });
    google();
    await voiceRun(made);
    const voices = synthesized().map(
      (request) =>
        (request.body as { voice: { languageCode: string; name: string } })
          .voice,
    );
    expect(voices[0]).toEqual({
      languageCode: "en-US",
      name: "en-US-Neural2-F",
    });
    expect(voices[3]).toEqual({
      languageCode: "es-ES",
      name: "es-ES-Neural2-A",
    });
  });

  it("records each clip's file, text, duration and words in the audio catalog", async () => {
    const made = project({ voices: NEURAL_EN });
    google();
    await voiceRun(made);

    const manifest = readVoiceManifest(made.config, made.dir, "en-US");
    expect(manifest.variants).toEqual(["default"]);
    expect(manifest.keys).toEqual({ intro: "h1" });
    expect(Object.keys(manifest.entries)).toEqual(["h1", "h2"]);
    expect(manifest.entries.h1.default).toEqual({
      voice: "en-US-Neural2-F",
      format: "MP3",
      speakingRate: 1,
      timing: "marks",
      clips: [
        {
          file: "en-US/h1-default-0.mp3",
          text: WELCOME,
          durationMs: mp3Ms(framesFor(WELCOME)),
          words: WELCOME_WORDS,
        },
        {
          file: "en-US/h1-default-1.mp3",
          text: CLICK,
          durationMs: mp3Ms(framesFor(CLICK)),
          words: [
            { text: "Click", startMs: 0, endMs: 200 },
            { text: "next", startMs: 200, endMs: 400 },
            { text: "to", startMs: 400, endMs: 600 },
            { text: "begin.", startMs: 600, endMs: 800 },
          ],
        },
      ],
    });
  });

  it("writes the audio it was sent, byte for byte", async () => {
    const made = project({ voices: NEURAL_EN });
    google();
    await voiceRun(made);
    expect(
      clipBytes(made, "en-US/h1-default-0.mp3").equals(
        mp3Of(framesFor(WELCOME)),
      ),
    ).toBe(true);
  });

  it("makes one clip of the whole message with clips set to message", async () => {
    const made = project({ voices: NEURAL_EN, clips: "message" });
    const { spoken } = google();
    await voiceRun(made);
    expect(spoken).toEqual([`${WELCOME} ${CLICK}`, THANKS]);
    const entry = entryOf(made, "en-US", "h1");
    expect(entry.clips).toHaveLength(1);
    expect(entry.clips[0].text).toBe(`${WELCOME} ${CLICK}`);
    expect(entry.clips[0].words).toHaveLength(8);
    expect(fileExists(made.dir, clipPath("en-US/h1-default-1.mp3"))).toBe(
      false,
    );
  });

  it("keeps a title and the name after it in one clip", async () => {
    const made = project(
      { voices: NEURAL_EN },
      {
        h1: {
          message: "Contact Dr. Smith today. Then call back.",
          origins: ["src/a.tsx:2"],
          voice: "intro",
        },
      },
    );
    const { spoken } = google();
    await voiceRun(made);
    expect(spoken).toEqual(["Contact Dr. Smith today.", "Then call back."]);
    expect(entryOf(made, "en-US", "h1").clips.map((clip) => clip.text)).toEqual(
      ["Contact Dr. Smith today.", "Then call back."],
    );
  });

  it("keeps a title from the config with the name after it", async () => {
    const made = project(
      { voices: NEURAL_EN, titles: ["Lic"] },
      {
        h1: {
          message: "Ask Lic. Ramos today. Then wait.",
          origins: ["src/a.tsx:2"],
          voice: "intro",
        },
      },
    );
    const { spoken } = google();
    await voiceRun(made);
    expect(spoken).toEqual(["Ask Lic. Ramos today.", "Then wait."]);
  });

  it("regenerates only the messages a change to the titles affects", async () => {
    const message = "Contact Dr. Smith today. Then call back.";
    const manifest: Manifest = {
      h1: { message, origins: ["src/a.tsx:2"], voice: "intro" },
      h2: MANIFEST.h2,
    };
    const first = project({ voices: NEURAL_EN }, manifest);
    const { spoken } = google();
    await voiceRun(first);
    expect(spoken).toEqual([
      "Contact Dr. Smith today.",
      "Then call back.",
      THANKS,
    ]);
    clearRequests();
    spoken.length = 0;

    // With the joining off, the engine's own cutting applies. This engine
    // ends a sentence after "Dr.", which the engine-boundary tests watch.
    const engineCut = splitSentences(message, "en-US", []);
    expect(engineCut.length).toBeGreaterThan(2);

    const second = reconfigure(first, { voices: NEURAL_EN, titles: false });
    await voiceRun(second);
    // Only the message with a title is voiced again; "Thank you." is left alone.
    expect(spoken).toEqual(engineCut);
    expect(
      entryOf(second, "en-US", "h1").clips.map((clip) => clip.text),
    ).toEqual(engineCut);
    expect(logged(/Done: 1\/1 message voices generated/)).toBe(true);
  });

  it("skips a message with no translation yet, and says to translate first", async () => {
    const made = project(
      { voices: { ...NEURAL_EN, "es-ES": "es-ES-Neural2-A" } },
      MANIFEST,
      { h1: SPANISH.h1 },
    );
    const { spoken } = google();
    await voiceRun(made);
    expect(spoken).not.toContain("Gracias.");
    expect(
      logged(
        /1 message\(s\) skipped for missing translations .* run "glotforge translate" first/,
      ),
    ).toBe(true);
    expect(entryOf(made, "es-ES", "h2")).toBeUndefined();
    expect(logged(/Done: 3\/3 message voices generated/)).toBe(true);
  });

  it("keeps to the locales it is given", async () => {
    const made = project({
      voices: { ...NEURAL_EN, "es-ES": "es-ES-Neural2-A" },
    });
    const { spoken } = google();
    await voiceRun(made, { yes: true, locales: ["es-ES"] });
    expect(spoken).toEqual([
      "Bienvenido al curso.",
      "Haz clic en siguiente.",
      "Gracias.",
    ]);
    expect(fileExists(made.dir, "i18n/voice/en-US.json")).toBe(false);
  });
});

describe("word timing", () => {
  it("asks a voice family that supports marks for timepoints", async () => {
    const made = project({ voices: NEURAL_EN });
    google();
    await voiceRun(made);
    expect(inputOf(synthesized()[0]).ssml).toBe(
      '<speak><mark name="w0"/>Welcome <mark name="w1"/>to <mark name="w2"/>the ' +
        '<mark name="w3"/>training.<mark name="w4"/></speak>',
    );
    expect(recognized()).toHaveLength(0);
    expect(entryOf(made, "en-US", "h1").timing).toBe("marks");
  });

  it("aligns through Speech-to-Text for a family that does not", async () => {
    const made = project({ voices: CHIRP_EN });
    google();
    await voiceRun(made);

    expect(inputOf(synthesized()[0])).toEqual({ text: WELCOME });
    expect(recognized()).toHaveLength(3);
    const entry = entryOf(made, "en-US", "h1");
    expect(entry.timing).toBe("align");
    expect(entry.clips[0].words).toEqual(WELCOME_WORDS);
    // 54 characters at $30 per million, plus the recognised audio.
    expect(logged(/54 characters . 0\.1 min aligned . cost \$0\.0027/)).toBe(
      true,
    );
  });

  it("switches to alignment when a voice ignores the marks, and says so", async () => {
    const made = project({ voices: NEURAL_EN });
    google({ marks: false });
    await voiceRun(made);

    const inputs = synthesized().map(inputOf);
    // The first sentence is asked for with marks; once they are ignored,
    // the rest of that message is asked for as plain text.
    expect(inputs[0].ssml).toBeDefined();
    expect(inputs[1]).toEqual({ text: CLICK });
    expect(recognized()).toHaveLength(3);
    expect(entryOf(made, "en-US", "h1").timing).toBe("align");
    expect(entryOf(made, "en-US", "h1").clips[0].words).toEqual(WELCOME_WORDS);
    expect(logged("note: en-US-Neural2-F ignores SSML marks")).toBe(true);
  });

  it("keeps sentence timing when the recogniser rejects the language, and says so", async () => {
    const made = project({ voices: CHIRP_EN });
    google({ rejectRecognition: true });
    await voiceRun(made);

    const entry = entryOf(made, "en-US", "h1");
    expect(entry.timing).toBe("sentence");
    expect(entry.clips).toHaveLength(2);
    expect(entry.clips[0].words).toBeUndefined();
    expect(entry.clips[0].durationMs).toBe(mp3Ms(framesFor(WELCOME)));
    // Asked once per message, then not again for its later sentences.
    expect(recognized()).toHaveLength(2);
    expect(
      logged(
        /note: Speech-to-Text rejected en-US .* sentence-level timing only/,
      ),
    ).toBe(true);
    expect(process.exitCode).toBeUndefined();
  });

  it("asks for no timing at all with wordTiming set to none", async () => {
    const made = project({ voices: NEURAL_EN, wordTiming: "none" });
    google();
    await voiceRun(made);
    expect(synthesized().map(inputOf)).toEqual([
      { text: WELCOME },
      { text: CLICK },
      { text: THANKS },
    ]);
    expect(recognized()).toHaveLength(0);
    expect(entryOf(made, "en-US", "h1").timing).toBe("sentence");
  });

  it("aligns a voice that supports marks when wordTiming is align", async () => {
    const made = project({ voices: NEURAL_EN, wordTiming: "align" });
    google();
    await voiceRun(made);
    expect(inputOf(synthesized()[0])).toEqual({ text: WELCOME });
    expect(recognized()).toHaveLength(3);
    expect(entryOf(made, "en-US", "h1").timing).toBe("align");
  });
});

describe("speech models", () => {
  const model = {
    model: "gemini-3.8-flash-tts",
    style: "Warm and clear.",
    voices: { "en-US": "Kore" },
    // Fixed prices, so the test does not depend on today's date.
    tokenPricing: { "gemini-3.8-flash-tts": { input: 1, output: 18 } },
    sttPerMinuteUsd: 0,
  };

  it("speaks through the model, with the style, and aligns the words", async () => {
    const made = project(model);
    const { spoken } = google();
    await voiceRun(made);

    // Listed first so a failed entry shows its reason, not just a missing clip.
    expect(failures()).toEqual([]);
    expect(spoken).toEqual([WELCOME, CLICK, THANKS]);
    expect(synthesized()).toHaveLength(0);
    expect(generated()).toHaveLength(3);
    expect(recognized()).toHaveLength(3);
    const sent = generated()[0].body as {
      contents: { parts: Record<string, unknown>[] }[];
      generationConfig: { speechConfig: { voiceConfig: { voice: string } } };
    };
    expect(sent.contents[0].parts[0]).toEqual({
      text: WELCOME,
      speechMetadata: { style: "Warm and clear." },
    });
    expect(sent.generationConfig.speechConfig.voiceConfig.voice).toBe("Kore");
  });

  it("encodes the model's raw audio as MP3 and records the model and style", async () => {
    const made = project(model);
    google();
    await voiceRun(made);

    const entry = entryOf(made, "en-US", "h1");
    expect(entry.voice).toBe("Kore");
    expect(entry.model).toBe("gemini-3.8-flash-tts");
    expect(entry.style).toBe("Warm and clear.");
    expect(entry.format).toBe("MP3");
    expect(entry.timing).toBe("align");
    expect(entry.clips[0].file).toBe("en-US/h1-default-0.mp3");
    // Half a second of audio, plus the encoder's padding.
    expect(entry.clips[0].durationMs).toBeGreaterThanOrEqual(490);
    expect(entry.clips[0].durationMs).toBeLessThanOrEqual(620);
    // An MP3 frame, not the raw audio that was sent.
    const bytes = clipBytes(made, "en-US/h1-default-0.mp3");
    expect(bytes[0]).toBe(0xff);
    expect(bytes.length).toBeLessThan(24000);
  });

  it("keeps the audio as WAV with the LINEAR16 format", async () => {
    const made = project({ ...model, format: "LINEAR16" });
    google();
    await voiceRun(made);
    const entry = entryOf(made, "en-US", "h1");
    expect(entry.clips[0].file).toBe("en-US/h1-default-0.wav");
    expect(entry.clips[0].durationMs).toBe(500);
    expect(
      clipBytes(made, "en-US/h1-default-0.wav").toString("ascii", 0, 4),
    ).toBe("RIFF");
  });

  it("costs the run from the tokens the model reports", async () => {
    const made = project(model);
    google();
    await voiceRun(made);
    // Three clips at 10 input and 20 output tokens: 3 x (10 x $1 + 20 x $18) per million.
    expect(logged(/cost \$0\.0011/)).toBe(true);
  });

  it("says when a speaking rate cannot be applied", async () => {
    const made = project({ ...model, speakingRate: 1.2 });
    google();
    await voiceRun(made);
    expect(logged("note: gemini-3.8-flash-tts takes no speaking rate")).toBe(
      true,
    );
    expect(entryOf(made, "en-US", "h1").speakingRate).toBe(1.2);
  });
});

describe("variants", () => {
  const two = {
    "en-US": { female: "en-US-Neural2-F", male: "en-US-Neural2-D" },
  };

  it("generates and names every variant separately", async () => {
    const made = project({ voices: two });
    google();
    await voiceRun(made);

    const manifest = readVoiceManifest(made.config, made.dir, "en-US");
    expect(manifest.variants).toEqual(["female", "male"]);
    expect(Object.keys(manifest.entries.h1)).toEqual(["female", "male"]);
    expect(manifest.entries.h1.female.voice).toBe("en-US-Neural2-F");
    expect(manifest.entries.h1.male.voice).toBe("en-US-Neural2-D");
    expect(manifest.entries.h1.male.clips[1].file).toBe("en-US/h1-male-1.mp3");
    expect(fileExists(made.dir, clipPath("en-US/h1-female-0.mp3"))).toBe(true);
    expect(fileExists(made.dir, clipPath("en-US/h1-male-0.mp3"))).toBe(true);
    // Two variants cost twice the characters.
    expect(synthesized()).toHaveLength(6);
    expect(logged(/Done: 4\/4 message voices generated . 108 characters/)).toBe(
      true,
    );
  });

  it("drops a variant removed from the config, files included, on the next generation", async () => {
    const first = project({ voices: two });
    google();
    await voiceRun(first);

    const second = reconfigure(first, {
      voices: { "en-US": { female: "en-US-Neural2-F" } },
    });
    await voiceRun(second, { yes: true, force: true });

    const manifest = readVoiceManifest(second.config, second.dir, "en-US");
    expect(manifest.variants).toEqual(["female"]);
    expect(Object.keys(manifest.entries.h1)).toEqual(["female"]);
    expect(fileExists(second.dir, clipPath("en-US/h1-female-0.mp3"))).toBe(
      true,
    );
    expect(fileExists(second.dir, clipPath("en-US/h1-male-0.mp3"))).toBe(false);
    expect(fileExists(second.dir, clipPath("en-US/h2-male-0.mp3"))).toBe(false);
  });

  describe("removed from the config", () => {
    const femaleOnly = { "en-US": { female: "en-US-Neural2-F" } };
    const maleClips = [
      "en-US/h1-male-0.mp3",
      "en-US/h1-male-1.mp3",
      "en-US/h2-male-0.mp3",
    ];

    /** The audio catalog as it is on disk, not as the config would read it. */
    const onDisk = (made: Made) =>
      JSON.parse(
        fs.readFileSync(path.join(made.dir, "i18n/voice/en-US.json"), "utf8"),
      ) as {
        variants: string[];
        entries: Record<string, Record<string, unknown>>;
      };

    async function twoVoicesGenerated() {
      const first = project({ voices: two });
      google();
      await voiceRun(first);
      clearRequests();
      return first;
    }

    it("is dropped from the catalog and its files, even when nothing needs generating", async () => {
      const second = reconfigure(await twoVoicesGenerated(), {
        voices: femaleOnly,
      });
      await voiceRun(second);

      expect(requests).toHaveLength(0);
      expect(
        logged(
          "Removed en-US / male, which is no longer in the config (3 clip file(s))",
        ),
      ).toBe(true);
      expect(logged("Nothing to generate")).toBe(true);
      // The catalog and the files change together.
      expect(onDisk(second).variants).toEqual(["female"]);
      expect(Object.keys(onDisk(second).entries.h1)).toEqual(["female"]);
      expect(Object.keys(onDisk(second).entries.h2)).toEqual(["female"]);
      for (const file of maleClips)
        expect(fileExists(second.dir, clipPath(file))).toBe(false);
      expect(fileExists(second.dir, clipPath("en-US/h1-female-0.mp3"))).toBe(
        true,
      );
    });

    it("is only reported by --dry-run, which changes nothing", async () => {
      const second = reconfigure(await twoVoicesGenerated(), {
        voices: femaleOnly,
      });
      await voiceRun(second, { dryRun: true });

      expect(
        logged(
          "en-US / male is no longer in the config — its 3 clip file(s) would be removed",
        ),
      ).toBe(true);
      expect(onDisk(second).variants).toEqual(["female", "male"]);
      expect(Object.keys(onDisk(second).entries.h1)).toEqual([
        "female",
        "male",
      ]);
      for (const file of maleClips)
        expect(fileExists(second.dir, clipPath(file))).toBe(true);
    });

    it("is listed in the plan and left alone when the prompt is declined", async () => {
      // The remaining voice changes too, so there is work to confirm.
      const second = reconfigure(await twoVoicesGenerated(), {
        voices: { "en-US": { female: "en-US-Neural2-C" } },
      });
      prompt.answer = "n";
      await voiceRun(second, {});

      expect(
        logged(
          "en-US / male is no longer in the config — its 3 clip file(s) will be removed",
        ),
      ).toBe(true);
      expect(logged("nothing was generated or spent")).toBe(true);
      expect(requests).toHaveLength(0);
      expect(onDisk(second).variants).toEqual(["female", "male"]);
      for (const file of maleClips)
        expect(fileExists(second.dir, clipPath(file))).toBe(true);
    });

    it("is removed once the prompt is accepted", async () => {
      const second = reconfigure(await twoVoicesGenerated(), {
        voices: { "en-US": { female: "en-US-Neural2-C" } },
      });
      await voiceRun(second, {});

      expect(synthesized()).toHaveLength(3);
      expect(onDisk(second).variants).toEqual(["female"]);
      for (const file of maleClips)
        expect(fileExists(second.dir, clipPath(file))).toBe(false);
    });

    it("leaves a --dry-run with work to do just as harmless", async () => {
      const second = reconfigure(await twoVoicesGenerated(), {
        voices: { "en-US": { female: "en-US-Neural2-C" } },
      });
      await voiceRun(second, { dryRun: true });

      expect(
        logged(
          "en-US / male is no longer in the config — its 3 clip file(s) would be removed",
        ),
      ).toBe(true);
      expect(requests).toHaveLength(0);
      for (const file of maleClips)
        expect(fileExists(second.dir, clipPath(file))).toBe(true);
    });
  });
});

describe("what counts as stale", () => {
  it("generates nothing on a second run", async () => {
    const made = project({ voices: NEURAL_EN });
    google();
    await voiceRun(made);
    clearRequests();
    await voiceRun(made);
    expect(requests).toHaveLength(0);
    expect(logged("Nothing to generate")).toBe(true);
    expect(logged("2 voiced entries are current")).toBe(true);
  });

  it("regenerates everything in scope with --force", async () => {
    const made = project({ voices: NEURAL_EN });
    google();
    await voiceRun(made);
    clearRequests();
    await voiceRun(made, { yes: true, force: true });
    expect(synthesized()).toHaveLength(3);
  });

  it("regenerates a locale whose voice changed", async () => {
    const first = project({ voices: NEURAL_EN });
    google();
    await voiceRun(first);
    clearRequests();

    const second = reconfigure(first, {
      voices: { "en-US": "en-US-Neural2-D" },
    });
    await voiceRun(second);
    expect(synthesized()).toHaveLength(3);
    expect(entryOf(second, "en-US", "h1").voice).toBe("en-US-Neural2-D");
  });

  it("regenerates when the speaking rate changes, and sends the new rate", async () => {
    const first = project({ voices: NEURAL_EN });
    google();
    await voiceRun(first);
    clearRequests();

    const second = reconfigure(first, { voices: NEURAL_EN, speakingRate: 1.2 });
    await voiceRun(second);
    expect(synthesized()).toHaveLength(3);
    expect(
      (synthesized()[0].body as { audioConfig: Record<string, unknown> })
        .audioConfig,
    ).toEqual({ audioEncoding: "MP3", speakingRate: 1.2 });
    expect(entryOf(second, "en-US", "h1").speakingRate).toBe(1.2);
  });

  it("regenerates only the message whose translation changed", async () => {
    const made = project({
      voices: { ...NEURAL_EN, "es-ES": "es-ES-Neural2-A" },
    });
    const { spoken } = google();
    await voiceRun(made);
    clearRequests();
    spoken.length = 0;

    writeCatalog(made.config, made.dir, "es-ES", {
      ...SPANISH,
      h2: "Muchas gracias.",
    });
    await voiceRun(made);
    expect(spoken).toEqual(["Muchas gracias."]);
    expect(entryOf(made, "es-ES", "h2").clips[0].text).toBe("Muchas gracias.");
    expect(logged(/Done: 1\/1 message voices generated/)).toBe(true);
  });

  it("regenerates in the new format and removes the old files", async () => {
    const first = project({ voices: NEURAL_EN });
    google();
    await voiceRun(first);
    clearRequests();

    const second = reconfigure(first, {
      voices: NEURAL_EN,
      format: "LINEAR16",
    });
    await voiceRun(second);
    expect(synthesized()).toHaveLength(3);
    expect(entryOf(second, "en-US", "h1").format).toBe("LINEAR16");
    expect(entryOf(second, "en-US", "h1").clips[0].durationMs).toBe(500);
    expect(fileExists(second.dir, clipPath("en-US/h1-default-0.wav"))).toBe(
      true,
    );
    expect(fileExists(second.dir, clipPath("en-US/h1-default-0.mp3"))).toBe(
      false,
    );
  });

  it("keeps the audio and only adds timing when just the timing setting changed", async () => {
    const first = project({ voices: CHIRP_EN, wordTiming: "none" });
    google();
    await voiceRun(first);
    const before = clipBytes(first, "en-US/h1-default-0.mp3");
    clearRequests();

    const second = reconfigure(first, { voices: CHIRP_EN });
    await voiceRun(second);
    // Nothing is synthesized again: the existing clips are sent for alignment.
    expect(synthesized()).toHaveLength(0);
    expect(recognized()).toHaveLength(3);
    expect(logged(/Estimate: 0 characters synthesized/)).toBe(true);
    const entry = entryOf(second, "en-US", "h1");
    expect(entry.timing).toBe("align");
    expect(entry.clips[0].words).toEqual(WELCOME_WORDS);
    expect(clipBytes(second, "en-US/h1-default-0.mp3").equals(before)).toBe(
      true,
    );
  });

  it("synthesizes again when the timing needs marks, which only come with new audio", async () => {
    const first = project({ voices: NEURAL_EN, wordTiming: "none" });
    google();
    await voiceRun(first);
    clearRequests();

    const second = reconfigure(first, { voices: NEURAL_EN });
    await voiceRun(second);
    expect(synthesized()).toHaveLength(3);
    expect(inputOf(synthesized()[0]).ssml).toBeDefined();
    expect(entryOf(second, "en-US", "h1").timing).toBe("marks");
  });
});

describe("failures", () => {
  it("leaves no stray files, reports the reason, and keeps what succeeded", async () => {
    const made = project({ voices: NEURAL_EN });
    google({ failText: CLICK });
    await voiceRun(made);

    // h1 failed on its second sentence, so its first clip is removed again.
    expect(fileExists(made.dir, clipPath("en-US/h1-default-0.mp3"))).toBe(
      false,
    );
    expect(entryOf(made, "en-US", "h1")).toBeUndefined();
    expect(entryOf(made, "en-US", "h2").clips[0].text).toBe(THANKS);
    expect(fileExists(made.dir, clipPath("en-US/h2-default-0.mp3"))).toBe(true);
    expect(logged(/Done: 1\/2 message voices generated/)).toBe(true);
    expect(logged("1 message(s) failed:")).toBe(true);
    expect(logged("en-US/default h1: Google API 400: Bad voice")).toBe(true);
    expect(
      logged('Re-run "glotforge voice" to retry the failed messages.'),
    ).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  it("picks up only the failed message on the next run", async () => {
    const made = project({ voices: NEURAL_EN });
    google({ failText: CLICK });
    await voiceRun(made);
    process.exitCode = undefined;
    resetNetwork();

    const { spoken } = google();
    await voiceRun(made);
    expect(spoken).toEqual([WELCOME, CLICK]);
    expect(entryOf(made, "en-US", "h1").clips).toHaveLength(2);
    expect(process.exitCode).toBeUndefined();
  });
});

describe("bucket storage", () => {
  const bucketVoice = (extra: Record<string, unknown> = {}) => ({
    voices: NEURAL_EN,
    storage: { type: "gcs", bucket: "my-audio", prefix: "i18n" },
    ...extra,
  });

  /** A bucket held in memory, answering the Cloud Storage requests. */
  function bucket() {
    vi.stubEnv("GLOTFORGE_TEST_SA", testServiceAccount().keyJson);
    answerSignIn();
    const objects = new Map<string, Buffer>();
    respond("storage.googleapis.com", (request) => {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/upload/")) {
        const body = Buffer.from(request.bytes ?? []);
        const name =
          /"name":"([^"]+)"/.exec(body.toString("latin1"))?.[1] ?? "";
        objects.set(name, body);
        return json({ name });
      }
      const object = decodeURIComponent(url.pathname.split("/o/")[1] ?? "");
      if (!object) {
        const prefix = url.searchParams.get("prefix") ?? "";
        const items = [...objects.keys()]
          .filter((name) => name.startsWith(prefix))
          .map((name) => ({ name }));
        return json({ items });
      }
      if (!objects.has(object))
        return json({ error: { message: "No such object" } }, 404);
      if (request.method === "DELETE") {
        objects.delete(object);
        return new Response(null, { status: 204 });
      }
      return json({ name: object });
    });
    return objects;
  }

  const names = (objects: Map<string, Buffer>) => [...objects.keys()].sort();
  const fingerprintOf = (sentence: string, extra = 0) =>
    audioFingerprint(mp3Of(framesFor(sentence, extra)));

  it("uploads clips under fingerprinted names and writes nothing locally", async () => {
    const made = project(bucketVoice());
    const objects = bucket();
    google();
    await voiceRun(made);

    expect(names(objects)).toEqual(
      [
        `i18n/en-US/h1-default-0.${fingerprintOf(WELCOME)}.mp3`,
        `i18n/en-US/h1-default-1.${fingerprintOf(CLICK)}.mp3`,
        `i18n/en-US/h2-default-0.${fingerprintOf(THANKS)}.mp3`,
      ].sort(),
    );
    expect(entryOf(made, "en-US", "h1").clips[0].file).toBe(
      `en-US/h1-default-0.${fingerprintOf(WELCOME)}.mp3`,
    );
    expect(fileExists(made.dir, "public/audio")).toBe(false);
    // The catalog is still written to the project and committed.
    expect(fileExists(made.dir, "i18n/voice/en-US.json")).toBe(true);
  });

  it("leaves replaced files in the bucket and says how to remove them", async () => {
    const made = project(bucketVoice());
    const objects = bucket();
    google();
    await voiceRun(made);
    resetNetwork();

    // The same sentences come back as different audio this time.
    const again = bucket();
    for (const [name, bytes] of objects) again.set(name, bytes);
    google({ extraFrames: 5 });
    await voiceRun(made, { yes: true, force: true });

    expect(again.size).toBe(6);
    expect(entryOf(made, "en-US", "h1").clips[0].file).toBe(
      `en-US/h1-default-0.${fingerprintOf(WELCOME, 5)}.mp3`,
    );
    expect(
      logged(/note: 3 replaced clip file\(s\) stay in gs:\/\/my-audio\/i18n/),
    ).toBe(true);
    expect(logged('"glotforge voice --prune" removes them')).toBe(true);
  });

  it("drops a removed variant from the catalog and leaves its files for --prune", async () => {
    const first = project(
      bucketVoice({
        voices: {
          "en-US": { female: "en-US-Neural2-F", male: "en-US-Neural2-D" },
        },
      }),
    );
    const objects = bucket();
    google();
    await voiceRun(first);
    expect(objects.size).toBe(6);
    clearRequests();

    const second = reconfigure(
      first,
      bucketVoice({ voices: { "en-US": { female: "en-US-Neural2-F" } } }),
    );
    await voiceRun(second);

    expect(
      logged(
        "en-US / male is no longer in the config — dropped from the catalog",
      ),
    ).toBe(true);
    expect(
      logged('stay in gs://my-audio/i18n until "glotforge voice --prune"'),
    ).toBe(true);
    // Nothing is deleted from a bucket by a run that generates nothing.
    expect(objects.size).toBe(6);
    expect(requests).toHaveLength(0);
    const catalog = JSON.parse(
      fs.readFileSync(path.join(second.dir, "i18n/voice/en-US.json"), "utf8"),
    ) as {
      variants: string[];
      entries: Record<string, Record<string, unknown>>;
    };
    expect(catalog.variants).toEqual(["female"]);
    expect(Object.keys(catalog.entries.h1)).toEqual(["female"]);
  });

  describe("--prune", () => {
    /** A bucket holding three current clips, three replaced ones and a stray file. */
    async function staleBucket() {
      const made = project(bucketVoice());
      const objects = bucket();
      google();
      await voiceRun(made);
      const old = names(objects);
      resetNetwork();

      const again = bucket();
      for (const [name, bytes] of objects) again.set(name, bytes);
      again.set("i18n/en-US/notes.txt", Buffer.from("not a clip"));
      google({ extraFrames: 5 });
      await voiceRun(made, { yes: true, force: true });
      clearRequests();
      return { made, objects: again, old };
    }

    it("lists what no catalog records and deletes nothing with --dry-run", async () => {
      const { made, objects } = await staleBucket();
      await voiceRun(made, { prune: true, dryRun: true });
      expect(
        logged(
          "gs://my-audio/i18n: 3 clip file(s) are not recorded in any catalog.",
        ),
      ).toBe(true);
      expect(objects.size).toBe(7);
      expect(prompt.asked).toHaveLength(0);
    });

    it("asks first, and deletes nothing when the answer is no", async () => {
      const { made, objects } = await staleBucket();
      prompt.answer = "n";
      await voiceRun(made, { prune: true });
      expect(prompt.asked[0]).toContain("Delete them?");
      expect(logged("nothing was deleted")).toBe(true);
      expect(objects.size).toBe(7);
    });

    it("deletes only the unrecorded clip files", async () => {
      const { made, objects, old } = await staleBucket();
      await voiceRun(made, { prune: true, yes: true });

      expect(logged("Deleted 3 clip file(s).")).toBe(true);
      for (const name of old) expect(objects.has(name)).toBe(false);
      // The current clips and the file that is not a clip are untouched.
      expect(objects.size).toBe(4);
      expect(objects.has("i18n/en-US/notes.txt")).toBe(true);
      expect(
        objects.has(`i18n/en-US/h1-default-0.${fingerprintOf(WELCOME, 5)}.mp3`),
      ).toBe(true);
      expect(synthesized()).toHaveLength(0);
    });

    it("says so when there is nothing to prune", async () => {
      const made = project(bucketVoice());
      bucket();
      google();
      await voiceRun(made);
      await voiceRun(made, { prune: true, yes: true });
      expect(logged("every clip file is recorded in a catalog")).toBe(true);
    });

    it("works on the local audio directory too", async () => {
      const made = project({ voices: NEURAL_EN });
      google();
      await voiceRun(made);
      writeFile(
        made.dir,
        clipPath("en-US/leftover-default-0.mp3"),
        "old audio",
      );
      await voiceRun(made, { prune: true, yes: true });
      expect(
        fileExists(made.dir, clipPath("en-US/leftover-default-0.mp3")),
      ).toBe(false);
      expect(fileExists(made.dir, clipPath("en-US/h1-default-0.mp3"))).toBe(
        true,
      );
    });
  });

  describe("--sync", () => {
    /** Clips generated locally, then the project pointed at a bucket. */
    async function localThenBucket() {
      const first = project({ voices: NEURAL_EN });
      google();
      await voiceRun(first);
      resetNetwork();
      const made = reconfigure(first, bucketVoice());
      const objects = bucket();
      google();
      return { made, objects };
    }

    it("uploads the recorded clips the bucket lacks, under the names they have", async () => {
      const { made, objects } = await localThenBucket();
      await voiceRun(made, { sync: true });

      expect(names(objects)).toEqual([
        "i18n/en-US/h1-default-0.mp3",
        "i18n/en-US/h1-default-1.mp3",
        "i18n/en-US/h2-default-0.mp3",
      ]);
      expect(
        logged(
          "gs://my-audio/i18n: 0 clip(s) already there, 3 to upload from public/audio/i18n",
        ),
      ).toBe(true);
      expect(logged("Uploaded 3 clip(s).")).toBe(true);
      // It copies; it does not generate, and it leaves the local files alone.
      expect(synthesized()).toHaveLength(0);
      expect(fileExists(made.dir, clipPath("en-US/h1-default-0.mp3"))).toBe(
        true,
      );
    });

    it("uploads nothing that is already there", async () => {
      const { made, objects } = await localThenBucket();
      await voiceRun(made, { sync: true });
      const uploads = requests.filter((request) =>
        request.url.includes("/upload/"),
      ).length;
      await voiceRun(made, { sync: true });
      expect(logged("3 clip(s) already there, 0 to upload")).toBe(true);
      expect(
        requests.filter((request) => request.url.includes("/upload/")).length,
      ).toBe(uploads);
      expect(objects.size).toBe(3);
    });

    it("only reports with --dry-run", async () => {
      const { made, objects } = await localThenBucket();
      await voiceRun(made, { sync: true, dryRun: true });
      expect(logged("3 to upload")).toBe(true);
      expect(objects.size).toBe(0);
    });

    it("reports a recorded clip that is in neither place", async () => {
      const { made, objects } = await localThenBucket();
      fs.unlinkSync(path.join(made.dir, clipPath("en-US/h2-default-0.mp3")));
      await voiceRun(made, { sync: true });

      expect(objects.size).toBe(2);
      expect(logged("1 recorded but found in neither place")).toBe(true);
      expect(logged("missing: en-US/h2-default-0.mp3")).toBe(true);
      expect(process.exitCode).toBe(1);
    });

    it("has nothing to do when clips are kept locally", async () => {
      const made = project({ voices: NEURAL_EN });
      google();
      await voiceRun(made);
      clearRequests();
      await voiceRun(made, { sync: true });
      expect(logged("there is nothing to sync")).toBe(true);
      expect(requests).toHaveLength(0);
    });
  });
});
