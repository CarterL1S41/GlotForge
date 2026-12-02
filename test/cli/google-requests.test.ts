import crypto from "crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  GoogleApiError,
  authorizedFetch,
  generateSpeech,
  googleError,
  recognizeWords,
  resolveCredentials,
  synthesize,
  type SynthesisRequest,
} from "../../src/cli/google";
import type { ResolvedConfig } from "../../src/shared/types";
import {
  TOKEN_ADDRESS,
  answerSignIn,
  testServiceAccount,
} from "../helpers/google";
import {
  installNetwork,
  json,
  requests,
  requestsTo,
  resetNetwork,
  respond,
  restoreNetwork,
  text,
} from "../helpers/network";

/**
 * The requests GlotForge sends to Google and how it reads the answers.
 * The network is a stand-in, so this pins GlotForge's side: it does not
 * show that Google accepts these requests.
 */

beforeAll(installNetwork);
afterAll(restoreNetwork);

afterEach(() => {
  vi.useRealTimers();
  resetNetwork();
  vi.unstubAllEnvs();
});

const TTS = "https://texttospeech.googleapis.com/v1beta1/text:synthesize";

function config(voice: Record<string, unknown> = {}): ResolvedConfig {
  return {
    voice: {
      credentialsEnv: "GLOTFORGE_TEST_SA",
      apiKeyEnv: "GLOTFORGE_TEST_KEY",
      project: "",
      location: "global",
      endpoint: "",
      sttRegion: "us-central1",
      sttModel: "chirp_2",
      ...voice,
    },
  } as unknown as ResolvedConfig;
}

/** Credentials from an API key: no sign-in request is needed. */
function keyCredentials() {
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
  vi.stubEnv("GLOTFORGE_TEST_KEY", "key-123");
  return resolveCredentials(config({ project: "my-project" }));
}

/** Credentials from the test service account. */
function accountCredentials() {
  vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
  vi.stubEnv("GLOTFORGE_TEST_SA", testServiceAccount().keyJson);
  return resolveCredentials(config());
}

const synthesis = (
  overrides: Partial<SynthesisRequest> = {},
): SynthesisRequest => ({
  text: "Click next",
  locale: "en-US",
  voice: "en-US-Neural2-F",
  model: "",
  style: "",
  format: "MP3",
  speakingRate: 1,
  ...overrides,
});

const AUDIO = Buffer.from([1, 2, 3, 4, 5]);
const audioAnswer = (extra: Record<string, unknown> = {}) =>
  json({ audioContent: AUDIO.toString("base64"), ...extra });

const sentBody = (index = 0) => requests[index].body as Record<string, unknown>;

/* -------------------------------- sign-in -------------------------------- */

describe("signing in with a service account", () => {
  const decode = (part: string) =>
    JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

  it("exchanges a signed assertion for a token", async () => {
    answerSignIn("token-abc");
    const account = testServiceAccount();
    const creds = accountCredentials();
    expect(await creds.bearer()).toBe("token-abc");

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(TOKEN_ADDRESS);
    expect(requests[0].method).toBe("POST");
    const form = requests[0].body as Record<string, string>;
    expect(form.grant_type).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");

    const [header, claims, signature] = form.assertion.split(".");
    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
    const claimed = decode(claims);
    expect(claimed.iss).toBe(account.email);
    expect(claimed.scope).toBe(
      "https://www.googleapis.com/auth/cloud-platform",
    );
    expect(claimed.aud).toBe(TOKEN_ADDRESS);
    expect(claimed.exp - claimed.iat).toBe(3600);
    expect(Math.abs(claimed.iat - Date.now() / 1000)).toBeLessThan(60);

    // The signature is real: it verifies against the account's public key.
    expect(
      crypto.verify(
        "RSA-SHA256",
        Buffer.from(`${header}.${claims}`),
        account.publicKey,
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
  });

  it("signs in once and reuses the token", async () => {
    answerSignIn("token-abc");
    const creds = accountCredentials();
    await creds.bearer();
    await creds.bearer();
    await creds.bearer();
    expect(requestsTo("oauth2.googleapis.com")).toHaveLength(1);
  });

  it("signs in again when the token is about to expire", async () => {
    // Thirty seconds of life is inside the one-minute safety margin.
    answerSignIn("short-lived", 30);
    const creds = accountCredentials();
    await creds.bearer();
    await creds.bearer();
    expect(requestsTo("oauth2.googleapis.com")).toHaveLength(2);
  });

  it("takes the project from the key", () => {
    expect(accountCredentials().project).toBe(testServiceAccount().project);
  });

  it("uses the token address the key names", async () => {
    const key = JSON.parse(testServiceAccount().keyJson);
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv(
      "GLOTFORGE_TEST_SA",
      JSON.stringify({ ...key, token_uri: "https://sts.example.test/token" }),
    );
    respond("sts.example.test", () =>
      json({ access_token: "elsewhere", expires_in: 3600 }),
    );
    const creds = resolveCredentials(config());
    expect(await creds.bearer()).toBe("elsewhere");
    expect(requests[0].url).toBe("https://sts.example.test/token");
  });

  it("explains a refused sign-in", async () => {
    respond("oauth2.googleapis.com", () =>
      text('{"error":"invalid_grant"}', 400, "Bad Request"),
    );
    await expect(accountCredentials().bearer()).rejects.toThrow(
      /service-account token exchange failed: 400 .*invalid_grant/,
    );
  });

  it("sends the token and the project with each request", async () => {
    answerSignIn("token-abc");
    respond("texttospeech", () => audioAnswer());
    await synthesize(accountCredentials(), synthesis());
    const [sent] = requestsTo("texttospeech");
    expect(sent.url).toBe(TTS);
    expect(sent.headers.authorization).toBe("Bearer token-abc");
    expect(sent.headers["x-goog-user-project"]).toBe("example-project");
    expect(sent.headers["content-type"]).toBe(
      "application/json; charset=utf-8",
    );
  });
});

describe("signing in with an API key", () => {
  it("puts the key on the address and sends no token", async () => {
    respond("texttospeech", () => audioAnswer());
    await synthesize(keyCredentials(), synthesis());
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(`${TTS}?key=key-123`);
    expect(requests[0].headers.authorization).toBeUndefined();
    expect(requests[0].headers["x-goog-user-project"]).toBe("my-project");
  });
});

/* ------------------------------- synthesis ------------------------------- */

describe("synthesize", () => {
  it("sends plain text for a request without word timing", async () => {
    respond("texttospeech", () => audioAnswer());
    const result = await synthesize(keyCredentials(), synthesis());
    expect(sentBody()).toEqual({
      input: { text: "Click next" },
      voice: { languageCode: "en-US", name: "en-US-Neural2-F" },
      audioConfig: { audioEncoding: "MP3" },
    });
    expect(result.audio.equals(AUDIO)).toBe(true);
    expect(result.timepoints).toBeNull();
  });

  it("sends marked SSML and asks for timepoints when given the words", async () => {
    respond("texttospeech", () =>
      audioAnswer({
        timepoints: [
          { markName: "w0", timeSeconds: 0 },
          { markName: "w1", timeSeconds: 0.3 },
          { markName: "w2", timeSeconds: 0.7 },
          { markName: "other", timeSeconds: 9 },
        ],
      }),
    );
    const result = await synthesize(
      keyCredentials(),
      synthesis({
        markWords: [
          { text: "Click", start: 0, end: 5 },
          { text: "next", start: 6, end: 10 },
        ],
      }),
    );
    expect(sentBody().input).toEqual({
      ssml: '<speak><mark name="w0"/>Click <mark name="w1"/>next<mark name="w2"/></speak>',
    });
    expect(sentBody().enableTimePointing).toEqual(["SSML_MARK"]);
    // Timepoints come back keyed by word number; names it did not write are ignored.
    expect([...(result.timepoints ?? [])]).toEqual([
      [0, 0],
      [1, 0.3],
      [2, 0.7],
    ]);
  });

  it("reports no timepoints when the voice returned none", async () => {
    const marked = synthesis({
      markWords: [{ text: "Click", start: 0, end: 5 }],
    });
    respond("texttospeech", () => audioAnswer({ timepoints: [] }));
    expect((await synthesize(keyCredentials(), marked)).timepoints).toBeNull();
    resetNetwork();
    respond("texttospeech", () => audioAnswer());
    expect((await synthesize(keyCredentials(), marked)).timepoints).toBeNull();
  });

  it("sends the speaking rate only when it is not 1", async () => {
    respond("texttospeech", () => audioAnswer());
    await synthesize(
      keyCredentials(),
      synthesis({ speakingRate: 1.25, format: "LINEAR16" }),
    );
    expect(sentBody().audioConfig).toEqual({
      audioEncoding: "LINEAR16",
      speakingRate: 1.25,
    });
  });

  it("names the speech model and sends the style as its prompt", async () => {
    respond("texttospeech", () => audioAnswer());
    await synthesize(
      keyCredentials(),
      synthesis({ voice: "Kore", model: "some-tts", style: "Warm and clear." }),
    );
    expect(sentBody().input).toEqual({
      text: "Click next",
      prompt: "Warm and clear.",
    });
    expect(sentBody().voice).toEqual({
      languageCode: "en-US",
      name: "Kore",
      modelName: "some-tts",
    });
  });

  it("sends no prompt without a style, or for a voice family", async () => {
    respond("texttospeech", () => audioAnswer());
    await synthesize(
      keyCredentials(),
      synthesis({ voice: "Kore", model: "some-tts" }),
    );
    await synthesize(
      keyCredentials(),
      synthesis({ style: "Ignored for a family." }),
    );
    expect(sentBody(0).input).toEqual({ text: "Click next" });
    expect(sentBody(1).input).toEqual({ text: "Click next" });
  });
});

/* ------------------------------ speech models ------------------------------ */

describe("generateSpeech", () => {
  const speech = {
    text: "Click next",
    voice: "Kore",
    model: "gemini-3.8-flash-tts",
    style: "",
  };
  const spoken = (extra: Record<string, unknown> = {}) =>
    json({
      candidates: [
        {
          content: {
            parts: [
              {
                inlineData: {
                  mimeType: "audio/L16;rate=24000",
                  data: AUDIO.toString("base64"),
                },
              },
            ],
          },
        },
      ],
      ...extra,
    });
  const silent = (finishReason?: string) =>
    json({
      candidates: [
        { ...(finishReason ? { finishReason } : {}), content: { parts: [] } },
      ],
    });

  it("calls the model on the global host by default", async () => {
    respond("aiplatform", () => spoken());
    await generateSpeech(keyCredentials(), config(), speech);
    expect(requests[0].url).toBe(
      "https://aiplatform.googleapis.com/v1/projects/my-project/locations/global" +
        "/publishers/google/models/gemini-3.8-flash-tts:generateContent?key=key-123",
    );
  });

  it("calls a region on its own host, or the endpoint the config names", async () => {
    respond("aiplatform", () => spoken());
    respond("speech.internal.example", () => spoken());
    await generateSpeech(
      keyCredentials(),
      config({ location: "us-central1" }),
      speech,
    );
    await generateSpeech(
      keyCredentials(),
      config({ location: "us-central1", endpoint: "speech.internal.example" }),
      speech,
    );
    expect(requests[0].url).toContain(
      "https://us-central1-aiplatform.googleapis.com/v1/projects/my-project/locations/us-central1/",
    );
    expect(requests[1].url).toContain(
      "https://speech.internal.example/v1/projects/my-project/locations/us-central1/",
    );
  });

  it("asks for audio in the chosen voice", async () => {
    respond("aiplatform", () => spoken());
    await generateSpeech(keyCredentials(), config(), speech);
    expect(sentBody()).toEqual({
      contents: [{ role: "user", parts: [{ text: "Click next" }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { voice: "Kore" } },
      },
    });
  });

  it("sends the style with the text", async () => {
    respond("aiplatform", () => spoken());
    await generateSpeech(keyCredentials(), config(), {
      ...speech,
      style: "Warm and clear.",
    });
    expect((sentBody().contents as { parts: unknown[] }[])[0].parts).toEqual([
      { text: "Click next", speechMetadata: { style: "Warm and clear." } },
    ]);
  });

  it("returns the audio, its type and the tokens billed", async () => {
    respond("aiplatform", () =>
      spoken({
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 50 },
      }),
    );
    const result = await generateSpeech(keyCredentials(), config(), speech);
    expect(result.audio.equals(AUDIO)).toBe(true);
    expect(result.mimeType).toBe("audio/L16;rate=24000");
    expect(result.tokens).toEqual({ input: 12, output: 50 });
  });

  it("reports no token counts when the answer has none", async () => {
    respond("aiplatform", () => spoken());
    expect(
      (await generateSpeech(keyCredentials(), config(), speech)).tokens,
    ).toBeUndefined();
  });

  it("asks again when the model answers without audio", async () => {
    let asked = 0;
    respond("aiplatform", () => (++asked < 3 ? silent() : spoken()));
    const result = await generateSpeech(keyCredentials(), config(), speech);
    expect(result.audio.equals(AUDIO)).toBe(true);
    expect(requests).toHaveLength(3);
  });

  it("gives up after three answers without audio, with the reason it was given", async () => {
    respond("aiplatform", () => silent("OTHER"));
    await expect(
      generateSpeech(keyCredentials(), config(), speech),
    ).rejects.toThrow("gemini-3.8-flash-tts: no audio in the response (OTHER)");
    expect(requests).toHaveLength(3);
  });

  it("reports a blocked text as a refusal, without asking again", async () => {
    respond("aiplatform", () =>
      json({ promptFeedback: { blockReason: "SAFETY" } }),
    );
    await expect(
      generateSpeech(keyCredentials(), config(), speech),
    ).rejects.toThrow("the speech model refused the text (SAFETY)");
    expect(requests).toHaveLength(1);
  });
});

/* ------------------------------- recognition ------------------------------- */

describe("recognizeWords", () => {
  it("asks the regional recogniser for word offsets in the clip's language", async () => {
    respond("speech.googleapis.com", () => json({ results: [] }));
    await recognizeWords(keyCredentials(), config(), AUDIO, "es-ES");
    expect(requests[0].url).toBe(
      "https://us-central1-speech.googleapis.com/v2/projects/my-project/locations/us-central1" +
        "/recognizers/_:recognize?key=key-123",
    );
    expect(sentBody()).toEqual({
      config: {
        model: "chirp_2",
        languageCodes: ["es-ES"],
        autoDecodingConfig: {},
        features: { enableWordTimeOffsets: true },
      },
      content: AUDIO.toString("base64"),
    });
  });

  it("uses the region and model the config names", async () => {
    respond("speech.googleapis.com", () => json({ results: [] }));
    await recognizeWords(
      keyCredentials(),
      config({ sttRegion: "europe-west4", sttModel: "long" }),
      AUDIO,
      "en-US",
    );
    expect(requests[0].url).toContain(
      "https://europe-west4-speech.googleapis.com/v2/",
    );
    expect(requests[0].url).toContain("/locations/europe-west4/");
    expect((sentBody().config as { model: string }).model).toBe("long");
  });

  it("reads the offsets as milliseconds, across every result", async () => {
    respond("speech.googleapis.com", () =>
      json({
        results: [
          {
            alternatives: [
              {
                transcript: "welcome to",
                words: [
                  { word: "welcome", startOffset: "0s", endOffset: "0.400s" },
                  { word: "to", startOffset: "0.400s", endOffset: "0.520s" },
                ],
              },
            ],
          },
          { alternatives: [{ words: [{ word: "next", endOffset: "1.2s" }] }] },
        ],
      }),
    );
    expect(
      await recognizeWords(keyCredentials(), config(), AUDIO, "en-US"),
    ).toEqual([
      { text: "welcome", startMs: 0, endMs: 400 },
      { text: "to", startMs: 400, endMs: 520 },
      // A word with no start offset starts at the beginning.
      { text: "next", startMs: 0, endMs: 1200 },
    ]);
  });

  it("returns nothing when nothing was heard", async () => {
    respond("speech.googleapis.com", () => json({}));
    expect(
      await recognizeWords(keyCredentials(), config(), AUDIO, "en-US"),
    ).toEqual([]);
  });
});

/* ---------------------------- retries and errors ---------------------------- */

describe("when Google is busy or refuses", () => {
  it("waits and tries again after a 429", async () => {
    vi.useFakeTimers();
    let asked = 0;
    respond("texttospeech", () =>
      ++asked === 1
        ? json({ error: { message: "Quota exceeded" } }, 429)
        : audioAnswer(),
    );
    const pending = synthesize(keyCredentials(), synthesis());
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).audio.equals(AUDIO)).toBe(true);
    expect(requests).toHaveLength(2);
  });

  it("backs off longer each time, then gives up with Google's message", async () => {
    vi.useFakeTimers();
    respond("texttospeech", () =>
      json({ error: { message: "Backend unavailable" } }, 503),
    );
    const pending = synthesize(keyCredentials(), synthesis());
    const failure = expect(pending).rejects.toThrow(
      "Google API 503: Backend unavailable",
    );

    await vi.advanceTimersByTimeAsync(999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(requests).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(4000);
    expect(requests).toHaveLength(4);
    await failure;
  });

  it("does not retry a request Google rejected outright", async () => {
    respond("texttospeech", () =>
      json({ error: { message: "Voice not found" } }, 400),
    );
    const failure = await synthesize(keyCredentials(), synthesis()).catch(
      (err: unknown) => err,
    );
    expect(failure).toBeInstanceOf(GoogleApiError);
    expect((failure as GoogleApiError).status).toBe(400);
    expect((failure as GoogleApiError).message).toBe(
      "Google API 400: Voice not found",
    );
    expect(requests).toHaveLength(1);
  });

  it("shows the raw body when the error is not JSON", async () => {
    respond("texttospeech", () => text("Forbidden by proxy", 403));
    await expect(synthesize(keyCredentials(), synthesis())).rejects.toThrow(
      "Google API 403: Forbidden by proxy",
    );
  });
});

describe("authorizedFetch", () => {
  it("returns the response as it came, so the caller decides what a 404 means", async () => {
    respond("storage.example.test", () =>
      json({ error: { message: "No such object" } }, 404),
    );
    const res = await authorizedFetch(
      keyCredentials(),
      "https://storage.example.test/o/a",
    );
    expect(res.status).toBe(404);
    expect((await googleError(res)).message).toBe(
      "Google API 404: No such object",
    );
  });

  it("adds the key to an address that already has a query", async () => {
    respond("storage.example.test", () => json({}));
    await authorizedFetch(
      keyCredentials(),
      "https://storage.example.test/o?fields=name",
    );
    expect(requests[0].url).toBe(
      "https://storage.example.test/o?fields=name&key=key-123",
    );
    expect(requests[0].method).toBe("GET");
  });

  it("sends bytes as bytes, with the caller's headers", async () => {
    respond("storage.example.test", () => json({}));
    await authorizedFetch(keyCredentials(), "https://storage.example.test/o", {
      method: "POST",
      headers: { "Content-Type": "audio/mpeg" },
      body: AUDIO,
    });
    expect(requests[0].method).toBe("POST");
    expect(requests[0].headers["content-type"]).toBe("audio/mpeg");
    expect(Buffer.from(requests[0].bytes ?? []).equals(AUDIO)).toBe(true);
  });

  it("retries a 429 the same way", async () => {
    vi.useFakeTimers();
    let asked = 0;
    respond("storage.example.test", () =>
      ++asked === 1 ? json({}, 429) : json({ ok: true }),
    );
    const pending = authorizedFetch(
      keyCredentials(),
      "https://storage.example.test/o",
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect((await pending).status).toBe(200);
    expect(requests).toHaveLength(2);
  });
});
