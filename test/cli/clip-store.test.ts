import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { audioFingerprint, openClipStore } from "../../src/cli/clip-store";
import { loadConfig } from "../../src/cli/config";
import { GoogleApiError } from "../../src/cli/google";
import { answerSignIn, testServiceAccount } from "../helpers/google";
import {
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
 * Where clip files live. The voice command reads and writes clips through
 * a store and does not care whether that is the app's own folder or a
 * bucket.
 */

beforeAll(installNetwork);
afterAll(restoreNetwork);

afterEach(() => {
  resetNetwork();
  removeProjects();
  vi.unstubAllEnvs();
});

const AUDIO = Buffer.from([10, 20, 30, 40, 50]);

describe("audioFingerprint", () => {
  it("is ten hex characters", () => {
    expect(audioFingerprint(AUDIO)).toMatch(/^[0-9a-f]{10}$/);
  });

  it("is the same for the same audio and different for different audio", () => {
    expect(audioFingerprint(AUDIO)).toBe(audioFingerprint(Buffer.from(AUDIO)));
    expect(audioFingerprint(AUDIO)).not.toBe(
      audioFingerprint(Buffer.from([10, 20, 30, 40, 51])),
    );
  });
});

describe("the local store", () => {
  function local(voice: Record<string, unknown> = {}) {
    const dir = makeProject(configFile({ locales: ["es-ES"], voice }));
    return { dir, store: openClipStore(loadConfig(dir), dir) };
  }

  it("is the app's audio directory", () => {
    const { store } = local();
    expect(store.kind).toBe("local");
    expect(store.label).toBe("public/audio/i18n");
    expect(local({ audioDir: "static/voice" }).store.label).toBe(
      "static/voice",
    );
  });

  it("writes a clip under its locale's folder and reads it back", async () => {
    const { dir, store } = local();
    await store.write("es-ES/abc-default-0.mp3", AUDIO);
    expect(fileExists(dir, "public/audio/i18n/es-ES/abc-default-0.mp3")).toBe(
      true,
    );
    expect((await store.read("es-ES/abc-default-0.mp3")).equals(AUDIO)).toBe(
      true,
    );
  });

  it("says whether a clip is there", async () => {
    const { store } = local();
    expect(await store.has("es-ES/abc-default-0.mp3")).toBe(false);
    await store.write("es-ES/abc-default-0.mp3", AUDIO);
    expect(await store.has("es-ES/abc-default-0.mp3")).toBe(true);
  });

  it("lists the clips of a locale as catalog paths", async () => {
    const { dir, store } = local();
    await store.write("es-ES/a-default-0.mp3", AUDIO);
    await store.write("es-ES/b-default-0.mp3", AUDIO);
    await store.write("fr-FR/c-default-0.mp3", AUDIO);
    // A folder inside a locale's folder is not a clip.
    writeFile(dir, "public/audio/i18n/es-ES/nested/x.mp3", "x");
    expect((await store.list("es-ES")).sort()).toEqual([
      "es-ES/a-default-0.mp3",
      "es-ES/b-default-0.mp3",
    ]);
    expect(await store.list("ja-JP")).toEqual([]);
  });

  it("removes clips, and does not mind one that is already gone", async () => {
    const { store } = local();
    await store.write("es-ES/a-default-0.mp3", AUDIO);
    await store.remove(["es-ES/a-default-0.mp3", "es-ES/never-existed.mp3"]);
    expect(await store.has("es-ES/a-default-0.mp3")).toBe(false);
  });

  it("makes no request", async () => {
    const { store } = local();
    await store.write("es-ES/a-default-0.mp3", AUDIO);
    await store.list("es-ES");
    expect(requests).toHaveLength(0);
  });
});

describe("the bucket store", () => {
  const OBJECTS = "https://storage.googleapis.com/storage/v1/b/my-audio/o";
  const UPLOAD =
    "https://storage.googleapis.com/upload/storage/v1/b/my-audio/o?uploadType=multipart";

  function bucket(storage: Record<string, unknown> = {}) {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv("GLOTFORGE_TEST_SA", testServiceAccount().keyJson);
    const dir = makeProject(
      configFile({
        locales: ["es-ES"],
        voice: {
          credentialsEnv: "GLOTFORGE_TEST_SA",
          apiKeyEnv: "GLOTFORGE_TEST_KEY",
          storage: {
            type: "gcs",
            bucket: "my-audio",
            prefix: "i18n",
            ...storage,
          },
        },
      }),
    );
    answerSignIn("bucket-token");
    return { dir, store: openClipStore(loadConfig(dir), dir) };
  }

  /** Answer every storage request through one function. */
  function storage(answer: (request: RecordedRequest) => Response): void {
    respond("storage.googleapis.com", answer);
  }

  const stored = () => requestsTo("storage.googleapis.com");

  it("is named after the bucket and its prefix", () => {
    expect(bucket().store.kind).toBe("gcs");
    expect(bucket().store.label).toBe("gs://my-audio/i18n");
    expect(bucket({ prefix: "" }).store.label).toBe("gs://my-audio");
  });

  it("needs no credentials until it is used", () => {
    const dir = makeProject(
      configFile({
        locales: ["es-ES"],
        voice: {
          credentialsEnv: "GLOTFORGE_TEST_SA",
          apiKeyEnv: "GLOTFORGE_TEST_KEY",
          storage: { type: "gcs", bucket: "my-audio" },
        },
      }),
    );
    expect(() => openClipStore(loadConfig(dir), dir)).not.toThrow();
  });

  it("refuses an API key, which cannot write to a bucket", async () => {
    vi.stubEnv("GOOGLE_CLOUD_PROJECT", "");
    vi.stubEnv("GLOTFORGE_TEST_KEY", "key-123");
    const dir = makeProject(
      configFile({
        locales: ["es-ES"],
        voice: {
          credentialsEnv: "GLOTFORGE_TEST_SA",
          apiKeyEnv: "GLOTFORGE_TEST_KEY",
          project: "my-project",
          storage: { type: "gcs", bucket: "my-audio" },
        },
      }),
    );
    const store = openClipStore(loadConfig(dir), dir);
    await expect(store.has("es-ES/a.mp3")).rejects.toThrow(
      "a storage bucket needs a service account",
    );
    expect(requests).toHaveLength(0);
  });

  it("signs in and sends the token and project with each request", async () => {
    const { store } = bucket();
    storage(() => json({ name: "i18n/es-ES/a.mp3" }));
    await store.has("es-ES/a.mp3");
    await store.has("es-ES/b.mp3");
    expect(requestsTo("oauth2.googleapis.com")).toHaveLength(1);
    expect(stored()[0].headers.authorization).toBe("Bearer bucket-token");
    expect(stored()[0].headers["x-goog-user-project"]).toBe("example-project");
  });

  it("says whether a clip is there, reading a 404 as no", async () => {
    const { store } = bucket();
    storage((request) =>
      request.url.includes("a.mp3")
        ? json({ name: "x" })
        : json({ error: { message: "No such object" } }, 404),
    );
    expect(await store.has("es-ES/a.mp3")).toBe(true);
    expect(await store.has("es-ES/b.mp3")).toBe(false);
    // The object name is the prefix plus the catalog path, as one encoded segment.
    expect(stored()[0].url).toBe(`${OBJECTS}/i18n%2Fes-ES%2Fa.mp3?fields=name`);
    expect(stored()[0].method).toBe("GET");
  });

  it("reports any other failure", async () => {
    const { store } = bucket();
    storage(() =>
      json({ error: { message: "Permission denied on bucket" } }, 403),
    );
    const failure = await store.has("es-ES/a.mp3").catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(GoogleApiError);
    expect((failure as GoogleApiError).message).toBe(
      "Google API 403: Permission denied on bucket",
    );
  });

  it("reads a clip's bytes", async () => {
    const { store } = bucket();
    storage(() => new Response(new Uint8Array(AUDIO), { status: 200 }));
    expect((await store.read("es-ES/a.mp3")).equals(AUDIO)).toBe(true);
    expect(stored()[0].url).toBe(`${OBJECTS}/i18n%2Fes-ES%2Fa.mp3?alt=media`);
  });

  it("uploads a clip with its name, type and caching in one request", async () => {
    const { store } = bucket();
    storage(() => json({ name: "i18n/es-ES/a.mp3" }));
    await store.write("es-ES/a.mp3", AUDIO);

    const [sent] = stored();
    expect(sent.url).toBe(UPLOAD);
    expect(sent.method).toBe("POST");
    const boundary =
      /^multipart\/related; boundary=(glotforge-[0-9a-f]+)$/.exec(
        sent.headers["content-type"],
      )?.[1];
    expect(boundary).toBeDefined();

    const body = Buffer.from(sent.bytes ?? []);
    const asText = body.toString("latin1");
    expect(
      asText.startsWith(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      ),
    ).toBe(true);
    expect(asText).toContain(
      JSON.stringify({
        name: "i18n/es-ES/a.mp3",
        contentType: "audio/mpeg",
        cacheControl: "private, max-age=31536000, immutable",
      }),
    );
    expect(asText).toContain(
      `--${boundary}\r\nContent-Type: audio/mpeg\r\n\r\n`,
    );
    expect(asText.endsWith(`\r\n--${boundary}--\r\n`)).toBe(true);
    // The audio itself is in there, byte for byte.
    expect(body.includes(AUDIO)).toBe(true);
  });

  it("uploads a WAV clip as WAV, with the caching the config asks for", async () => {
    const { store } = bucket({ cacheControl: "public, max-age=60" });
    storage(() => json({}));
    await store.write("es-ES/a.wav", AUDIO);
    const asText = Buffer.from(stored()[0].bytes ?? []).toString("latin1");
    expect(asText).toContain('"contentType":"audio/wav"');
    expect(asText).toContain('"cacheControl":"public, max-age=60"');
    expect(asText).toContain("Content-Type: audio/wav\r\n\r\n");
  });

  it("reports an upload the bucket refused", async () => {
    const { store } = bucket();
    storage(() => json({ error: { message: "Bucket not found" } }, 404));
    await expect(store.write("es-ES/a.mp3", AUDIO)).rejects.toThrow(
      "Google API 404: Bucket not found",
    );
  });

  it("removes clips, and does not mind one that is already gone", async () => {
    const { store } = bucket();
    storage((request) =>
      request.url.includes("gone.mp3")
        ? json({ error: { message: "No such object" } }, 404)
        : new Response(null, { status: 204 }),
    );
    await store.remove(["es-ES/a.mp3", "es-ES/gone.mp3"]);
    expect(stored().map((request) => request.method)).toEqual([
      "DELETE",
      "DELETE",
    ]);
    expect(stored()[0].url).toBe(`${OBJECTS}/i18n%2Fes-ES%2Fa.mp3`);
  });

  it("stops removing when the bucket refuses", async () => {
    const { store } = bucket();
    storage(() => json({ error: { message: "Permission denied" } }, 403));
    await expect(store.remove(["es-ES/a.mp3", "es-ES/b.mp3"])).rejects.toThrow(
      "Google API 403: Permission denied",
    );
    expect(stored()).toHaveLength(1);
  });

  it("lists a locale's clips across pages, as catalog paths", async () => {
    const { store } = bucket();
    storage((request) =>
      request.url.includes("pageToken=page-2")
        ? json({ items: [{ name: "i18n/es-ES/c.mp3" }] })
        : json({
            items: [{ name: "i18n/es-ES/a.mp3" }, { name: "i18n/es-ES/b.mp3" }],
            nextPageToken: "page-2",
          }),
    );
    expect(await store.list("es-ES")).toEqual([
      "es-ES/a.mp3",
      "es-ES/b.mp3",
      "es-ES/c.mp3",
    ]);
    expect(stored()).toHaveLength(2);
    expect(stored()[0].url).toBe(
      `${OBJECTS}?prefix=i18n%2Fes-ES%2F&fields=items(name)%2CnextPageToken`,
    );
    expect(stored()[1].url).toContain("&pageToken=page-2");
  });

  it("lists nothing for a locale with no clips", async () => {
    const { store } = bucket();
    storage(() => json({}));
    expect(await store.list("ja-JP")).toEqual([]);
  });

  it("works without a prefix", async () => {
    const { store } = bucket({ prefix: "" });
    storage((request) =>
      request.method === "GET" && request.url.includes("prefix=")
        ? json({ items: [{ name: "es-ES/a.mp3" }] })
        : json({ name: "es-ES/a.mp3" }),
    );
    await store.has("es-ES/a.mp3");
    expect(stored()[0].url).toBe(`${OBJECTS}/es-ES%2Fa.mp3?fields=name`);
    expect(await store.list("es-ES")).toEqual(["es-ES/a.mp3"]);
    expect(stored()[1].url).toContain("prefix=es-ES%2F");
  });
});
