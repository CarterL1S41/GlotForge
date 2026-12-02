import { afterEach, describe, expect, it, vi } from "vitest";
import {
  familyHonoursMarks,
  generateContentHost,
  markedSsml,
  pricePerMillionChars,
  pricePerMillionTokens,
  resolveCredentials,
} from "../../src/cli/google";
import type { ResolvedConfig } from "../../src/shared/types";

/**
 * The parts of the Google client that make no request: the SSML sent for
 * mark timing, the prices behind the estimate, where a speech model is
 * called, and which credentials are picked.
 */

/** Only the voice settings these functions read. */
function config(voice: Record<string, unknown>): ResolvedConfig {
  return { voice } as unknown as ResolvedConfig;
}

describe("markedSsml", () => {
  it("puts a mark before every word and one at the end", () => {
    expect(
      markedSsml("Click next", [
        { start: 0, end: 5 },
        { start: 6, end: 10 },
      ]),
    ).toBe(
      '<speak><mark name="w0"/>Click <mark name="w1"/>next<mark name="w2"/></speak>',
    );
  });

  it("keeps the text between and around the words", () => {
    expect(
      markedSsml("  Hi  there  ", [
        { start: 2, end: 4 },
        { start: 6, end: 11 },
      ]),
    ).toBe(
      '<speak>  <mark name="w0"/>Hi  <mark name="w1"/>there  <mark name="w2"/></speak>',
    );
  });

  it("escapes the characters XML reserves", () => {
    expect(
      markedSsml("A&B <C>", [
        { start: 0, end: 3 },
        { start: 4, end: 7 },
      ]),
    ).toBe(
      '<speak><mark name="w0"/>A&amp;B <mark name="w1"/>&lt;C&gt;<mark name="w2"/></speak>',
    );
    expect(markedSsml('"it\'s"', [{ start: 0, end: 6 }])).toBe(
      '<speak><mark name="w0"/>&quot;it&apos;s&quot;<mark name="w1"/></speak>',
    );
  });

  it("still closes with a mark when there are no words", () => {
    expect(markedSsml("Hi", [])).toBe('<speak>Hi<mark name="w0"/></speak>');
  });
});

describe("pricePerMillionChars", () => {
  it.each([
    ["en-US-Chirp3-HD-Aoede", 30],
    ["en-US-Studio-O", 160],
    ["en-US-Journey-D", 30],
    ["fr-FR-Neural2-A", 16],
    ["en-US-Polyglot-1", 16],
    ["en-US-News-K", 16],
    ["en-US-Wavenet-D", 4],
    ["en-US-Standard-A", 4],
  ])("prices %s at $%d per million characters", (voice, price) => {
    expect(pricePerMillionChars(voice, {})).toBe(price);
  });

  it("prices a voice it does not recognise at the highest common rate", () => {
    expect(pricePerMillionChars("Kore", {})).toBe(30);
  });

  it("lets the config override or add a price, whatever the letter case", () => {
    expect(pricePerMillionChars("fr-FR-Neural2-A", { Neural2: 20 })).toBe(20);
    expect(
      pricePerMillionChars("en-US-Chirp3-HD-Aoede", { "chirp3-hd": 25 }),
    ).toBe(25);
    expect(pricePerMillionChars("en-US-Custom-A", { Custom: 7 })).toBe(7);
  });
});

describe("pricePerMillionTokens", () => {
  const beforeIntroEnds = new Date("2026-12-31T23:59:59Z");
  const afterIntroEnds = new Date("2027-01-01T00:00:00Z");

  it("uses the introductory price until it ends", () => {
    expect(
      pricePerMillionTokens("gemini-3.8-flash-tts", {}, beforeIntroEnds),
    ).toEqual({
      input: 0.5,
      output: 9,
    });
    expect(
      pricePerMillionTokens("gemini-3.8-flash-lite-tts", {}, beforeIntroEnds),
    ).toEqual({
      input: 0.5,
      output: 6,
    });
  });

  it("uses the list price from then on", () => {
    expect(
      pricePerMillionTokens("gemini-3.8-flash-tts", {}, afterIntroEnds),
    ).toEqual({
      input: 1,
      output: 18,
    });
    expect(
      pricePerMillionTokens("gemini-3.8-flash-lite-tts", {}, afterIntroEnds),
    ).toEqual({
      input: 1,
      output: 12,
    });
  });

  it("matches the model name whatever the letter case", () => {
    expect(
      pricePerMillionTokens("Gemini-3.8-Flash-TTS", {}, afterIntroEnds),
    ).toEqual({
      input: 1,
      output: 18,
    });
  });

  it("has no price for a model it does not know", () => {
    expect(
      pricePerMillionTokens("some-other-tts", {}, afterIntroEnds),
    ).toBeNull();
  });

  it("lets the config override or add a price", () => {
    const configured = {
      "gemini-3.8-flash-tts": { input: 2, output: 20 },
      "some-other-tts": { input: 3, output: 30 },
    };
    expect(
      pricePerMillionTokens(
        "gemini-3.8-flash-tts",
        configured,
        beforeIntroEnds,
      ),
    ).toEqual({
      input: 2,
      output: 20,
    });
    expect(
      pricePerMillionTokens("some-other-tts", configured, afterIntroEnds),
    ).toEqual({
      input: 3,
      output: 30,
    });
  });
});

describe("familyHonoursMarks", () => {
  it.each([
    ["fr-FR-Neural2-A"],
    ["en-US-Wavenet-D"],
    ["en-US-Standard-A"],
    ["en-US-News-K"],
    ["en-US-Polyglot-1"],
  ])("says %s returns mark timepoints", (voice) => {
    expect(familyHonoursMarks(voice)).toBe(true);
  });

  it.each([["en-US-Chirp3-HD-Aoede"], ["en-US-Studio-O"], ["Kore"]])(
    "says %s does not",
    (voice) => {
      expect(familyHonoursMarks(voice)).toBe(false);
    },
  );
});

describe("generateContentHost", () => {
  it("uses the global host by default", () => {
    expect(
      generateContentHost(config({ endpoint: "", location: "global" })),
    ).toBe("aiplatform.googleapis.com");
  });

  it("uses the regional host for a region", () => {
    expect(
      generateContentHost(config({ endpoint: "", location: "us-central1" })),
    ).toBe("us-central1-aiplatform.googleapis.com");
  });

  it("uses a configured endpoint over both", () => {
    expect(
      generateContentHost(
        config({
          endpoint: "speech.internal.example",
          location: "us-central1",
        }),
      ),
    ).toBe("speech.internal.example");
  });
});

describe("resolveCredentials", () => {
  // Names nothing else sets, so the real environment is never read or changed.
  const names = {
    credentialsEnv: "GLOTFORGE_TEST_CREDENTIALS",
    apiKeyEnv: "GLOTFORGE_TEST_KEY",
  };
  const serviceAccount = JSON.stringify({
    client_email: "voice@example-project.iam.gserviceaccount.com",
    private_key: "not a real key",
    project_id: "example-project",
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("says which variables to set when there are no credentials", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    expect(() => resolveCredentials(config({ ...names, project: "" }))).toThrow(
      /no Google credentials: set GLOTFORGE_TEST_CREDENTIALS to a service-account key, or GLOTFORGE_TEST_KEY to an API key/,
    );
  });

  it("needs a project with an API key", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv("GLOTFORGE_TEST_KEY", "key-123");
    expect(() => resolveCredentials(config({ ...names, project: "" }))).toThrow(
      "voice.project (or GOOGLE_CLOUD_PROJECT) is required when authenticating with an API key",
    );
  });

  it("uses an API key with the configured project", async () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv("GLOTFORGE_TEST_KEY", "key-123");
    const creds = resolveCredentials(
      config({ ...names, project: "my-project" }),
    );
    expect(creds.kind).toBe("api-key");
    expect(creds.project).toBe("my-project");
    expect(creds.apiKey).toBe("key-123");
    expect(await creds.bearer()).toBeNull();
  });

  it("takes the project from GOOGLE_CLOUD_PROJECT when the config names none", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "env-project");
    vi.stubEnv("GLOTFORGE_TEST_KEY", "key-123");
    expect(resolveCredentials(config({ ...names, project: "" })).project).toBe(
      "env-project",
    );
  });

  it("reads a service-account key given as JSON, with its project", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv("GLOTFORGE_TEST_CREDENTIALS", serviceAccount);
    const creds = resolveCredentials(config({ ...names, project: "" }));
    expect(creds.kind).toBe("service-account");
    expect(creds.project).toBe("example-project");
  });

  it("prefers the service account when both are set", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv("GLOTFORGE_TEST_CREDENTIALS", serviceAccount);
    vi.stubEnv("GLOTFORGE_TEST_KEY", "key-123");
    expect(resolveCredentials(config({ ...names, project: "" })).kind).toBe(
      "service-account",
    );
  });

  it("prefers the configured project over the one in the key", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv("GLOTFORGE_TEST_CREDENTIALS", serviceAccount);
    expect(
      resolveCredentials(config({ ...names, project: "override" })).project,
    ).toBe("override");
  });

  it("explains a service-account key it cannot use", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv("GLOTFORGE_TEST_CREDENTIALS", "{ not json");
    expect(() => resolveCredentials(config({ ...names, project: "" }))).toThrow(
      /service-account key is not valid JSON/,
    );
    vi.stubEnv("GLOTFORGE_TEST_CREDENTIALS", '{"client_email":"a@b.c"}');
    expect(() => resolveCredentials(config({ ...names, project: "" }))).toThrow(
      "service-account key is missing client_email or private_key",
    );
    vi.stubEnv("GLOTFORGE_TEST_CREDENTIALS", "no/such/key-file.json");
    expect(() => resolveCredentials(config({ ...names, project: "" }))).toThrow(
      "service-account file not found: no/such/key-file.json",
    );
  });

  it("needs a project when the key carries none", () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv(
      "GLOTFORGE_TEST_CREDENTIALS",
      JSON.stringify({ client_email: "a@b.c", private_key: "not a real key" }),
    );
    expect(() => resolveCredentials(config({ ...names, project: "" }))).toThrow(
      /voice\.project is required/,
    );
  });
});
