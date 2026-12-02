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
  readCatalog,
  writeCatalog,
  writeManifest,
} from "../../src/cli/catalog";
import { loadConfig } from "../../src/cli/config";
import { languageLabel } from "../../src/cli/status";
import { runTranslate, type TranslateOptions } from "../../src/cli/translate";
import { languageWeight } from "../../src/cli/weights";
import type { Manifest } from "../../src/shared/types";
import {
  installNetwork,
  json,
  requests,
  resetNetwork,
  respond,
  restoreNetwork,
  text,
  type RecordedRequest,
} from "../helpers/network";
import {
  configFile,
  fileExists,
  makeProject,
  removeProjects,
} from "../helpers/project";

/**
 * translate is the command that spends money, so these tests run it for
 * real against a throwaway project, with a made-up provider answering in
 * place of the network. They check what is sent, what is written, and
 * that a bad answer never reaches a catalog.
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

const ENDPOINT = "http://provider.test/v1/chat/completions";

beforeAll(installNetwork);
afterAll(restoreNetwork);

let logs: string[] = [];
let warnings: string[] = [];

afterEach(() => {
  resetNetwork();
  removeProjects();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.exitCode = undefined;
  prompt.answer = "y";
  prompt.asked.length = 0;
});

/* -------------------------------- project -------------------------------- */

const MANIFEST: Manifest = {
  h1: { message: "Save", origins: ["src/app/home.tsx:2"] },
  h2: {
    message: "Wire",
    context: "wire as in wire request",
    origins: ["src/app/audits/page.tsx:3"],
  },
  h3: { message: "Hello {name}", origins: ["src/app/audits/page.tsx:9"] },
};

function translation(overrides: Record<string, unknown> = {}) {
  return {
    model: "fake:model-a",
    thinking: false,
    concurrency: 1,
    appContext: "Acme Dashboard, internal finance tooling.",
    glossary: {
      book: "record a transaction, never a publication",
      Acme: "keep untranslated",
    },
    providers: { fake: { baseUrl: "http://provider.test/v1", apiKeyEnv: "" } },
    models: {
      "fake:model-a": { inputPerMTok: 1, outputPerMTok: 2 },
      "fake:model-b": { inputPerMTok: 3, outputPerMTok: 4 },
    },
    ...overrides,
  };
}

function project(
  manifest: Manifest = MANIFEST,
  settings: Record<string, unknown> = translation(),
  locales = ["es-ES", "fr-FR"],
  sourceLocale = "en-US",
) {
  const dir = makeProject(
    configFile({ locales, sourceLocale, translation: settings }),
  );
  const config = loadConfig(dir);
  writeManifest(config, dir, manifest);
  return { dir, config };
}

/** Run the command with its output captured instead of printed. */
async function translate(
  made: ReturnType<typeof project>,
  options: TranslateOptions = { yes: true },
): Promise<void> {
  logs = [];
  warnings = [];
  vi.spyOn(console, "log").mockImplementation((line?: unknown) => {
    logs.push(String(line));
  });
  vi.spyOn(console, "warn").mockImplementation((line?: unknown) => {
    warnings.push(String(line));
  });
  await runTranslate(made.config, made.dir, options);
}

const logged = (fragment: string | RegExp) =>
  logs.some((line) =>
    typeof fragment === "string"
      ? line.includes(fragment)
      : fragment.test(line),
  );

/* ------------------------------- the provider ------------------------------- */

interface Item {
  id: string;
  message: string;
  context?: string;
}

interface Call {
  locale: string;
  model: string;
  system: string;
  user: string;
  items: Item[];
  body: Record<string, unknown>;
}

/** What the provider was asked, read back out of a recorded request. */
function callOf(request: RecordedRequest): Call {
  const body = request.body as {
    model: string;
    messages: { role: string; content: string }[];
  } & Record<string, unknown>;
  const system = body.messages[0].content;
  const user = body.messages[1].content;
  // The payload is a JSON array; a retry adds a note after it.
  const items = JSON.parse(user.slice(0, user.lastIndexOf("]") + 1)) as Item[];
  const locale = /into .+? \(([A-Za-z-]+)\)\./.exec(system)?.[1] ?? "";
  return { locale, model: body.model, system, user, items, body };
}

const calls = () => requests.map(callOf);

/** A translation that keeps every placeholder and tag: the message, labelled. */
const labelled = (item: Item, call: Call) => `[${call.locale}] ${item.message}`;

interface ProviderOptions {
  /** The translation for one item; undefined leaves the id out of the answer. */
  translate?: (item: Item, call: Call, attempt: number) => string | undefined;
  /** Replace the whole response for a request (attempt counts from 1). */
  reply?: (call: Call, attempt: number) => Response | undefined;
  usage?: { prompt_tokens: number; completion_tokens: number };
  /** Wrap the JSON answer, to imitate a model that adds commentary. */
  wrap?: (answer: string) => string;
}

/**
 * Stand in for the provider. An attempt is counted per message and locale,
 * so a retry that sends only the failed messages is their second attempt.
 */
function provider(options: ProviderOptions = {}): void {
  const attempts = new Map<string, number>();
  respond(ENDPOINT, (request) => {
    const call = callOf(request);
    const attemptOf = new Map<string, number>();
    for (const item of call.items) {
      const key = `${call.locale}:${item.id}`;
      const attempt = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, attempt);
      attemptOf.set(item.id, attempt);
    }
    const replaced = options.reply?.(
      call,
      attemptOf.get(call.items[0]?.id) ?? 1,
    );
    if (replaced) return replaced;
    const answer: Record<string, string> = {};
    for (const item of call.items) {
      const translated = (options.translate ?? labelled)(
        item,
        call,
        attemptOf.get(item.id) ?? 1,
      );
      if (translated !== undefined) answer[item.id] = translated;
    }
    const content = JSON.stringify(answer);
    return json({
      choices: [
        {
          message: { content: options.wrap ? options.wrap(content) : content },
          finish_reason: "stop",
        },
      ],
      usage: options.usage ?? { prompt_tokens: 100, completion_tokens: 50 },
    });
  });
}

const finished = (reason: string) =>
  json({
    choices: [{ message: { content: "" }, finish_reason: reason }],
    usage: { prompt_tokens: 100, completion_tokens: 0 },
  });

/* ---------------------------------- tests ---------------------------------- */

describe("what gets translated", () => {
  it("fills every locale's catalog", async () => {
    const made = project();
    provider();
    await translate(made);

    expect(readCatalog(made.config, made.dir, "es-ES")).toEqual({
      h1: "[es-ES] Save",
      h2: "[es-ES] Wire",
      h3: "[es-ES] Hello {name}",
    });
    expect(readCatalog(made.config, made.dir, "fr-FR")).toEqual({
      h1: "[fr-FR] Save",
      h2: "[fr-FR] Wire",
      h3: "[fr-FR] Hello {name}",
    });
    expect(calls().map((call) => call.locale)).toEqual(["es-ES", "fr-FR"]);
    expect(logged(/Done: 6\/6 translated/)).toBe(true);
    expect(process.exitCode).toBeUndefined();
  });

  it("sends only what a catalog is missing, and leaves the rest as it was", async () => {
    const made = project();
    writeCatalog(made.config, made.dir, "es-ES", { h1: "Guardar" });
    writeCatalog(made.config, made.dir, "fr-FR", {
      h1: "A",
      h2: "B",
      h3: "C {name}",
    });
    provider();
    await translate(made);

    // French is complete, so only Spanish is asked about, and not for h1.
    expect(calls()).toHaveLength(1);
    expect(calls()[0].locale).toBe("es-ES");
    expect(calls()[0].items.map((item) => item.id)).toEqual(["h2", "h3"]);
    expect(readCatalog(made.config, made.dir, "es-ES")).toEqual({
      h1: "Guardar",
      h2: "[es-ES] Wire",
      h3: "[es-ES] Hello {name}",
    });
    expect(readCatalog(made.config, made.dir, "fr-FR")).toEqual({
      h1: "A",
      h2: "B",
      h3: "C {name}",
    });
  });

  it("sends nothing when every catalog is complete", async () => {
    const made = project();
    for (const locale of ["es-ES", "fr-FR"]) {
      writeCatalog(made.config, made.dir, locale, {
        h1: "A",
        h2: "B",
        h3: "C {name}",
      });
    }
    provider();
    await translate(made);
    expect(requests).toHaveLength(0);
    expect(logged("Nothing to translate")).toBe(true);
  });

  it("translates again with --force", async () => {
    const made = project();
    writeCatalog(made.config, made.dir, "es-ES", {
      h1: "Guardar",
      h2: "B",
      h3: "C {name}",
    });
    provider();
    await translate(made, { yes: true, force: true, locales: ["es-ES"] });
    expect(calls()[0].items.map((item) => item.id)).toEqual(["h1", "h2", "h3"]);
    expect(readCatalog(made.config, made.dir, "es-ES").h1).toBe("[es-ES] Save");
  });

  it("keeps to the locales it is given", async () => {
    const made = project();
    provider();
    await translate(made, { yes: true, locales: ["fr-FR"] });
    expect(calls().map((call) => call.locale)).toEqual(["fr-FR"]);
    expect(fileExists(made.dir, "i18n/catalog/es-ES.json")).toBe(false);
  });

  it("refuses a locale the config does not list", async () => {
    const made = project();
    provider();
    await expect(
      translate(made, { yes: true, locales: ["de-DE"] }),
    ).rejects.toThrow('locale "de-DE" is not in i18n.config.json');
    expect(requests).toHaveLength(0);
  });

  it("keeps to messages from the files --include names", async () => {
    const made = project();
    provider();
    await translate(made, {
      yes: true,
      locales: ["es-ES"],
      include: ["src/app/audits/**"],
    });
    expect(calls()[0].items.map((item) => item.id)).toEqual(["h2", "h3"]);
    expect(Object.keys(readCatalog(made.config, made.dir, "es-ES"))).toEqual([
      "h2",
      "h3",
    ]);
  });

  it("skips messages that only come from files --exclude names", async () => {
    const made = project();
    provider();
    await translate(made, {
      yes: true,
      locales: ["es-ES"],
      exclude: ["src/app/audits/**"],
    });
    expect(calls()[0].items.map((item) => item.id)).toEqual(["h1"]);
  });

  it("splits the work into batches", async () => {
    const manifest: Manifest = {};
    for (let i = 1; i <= 5; i++)
      manifest[`m${i}`] = { message: `Message ${i}`, origins: ["src/a.tsx:1"] };
    const made = project(manifest);
    provider();
    await translate(made, { yes: true, locales: ["es-ES"], batchSize: 2 });
    expect(calls().map((call) => call.items.map((item) => item.id))).toEqual([
      ["m1", "m2"],
      ["m3", "m4"],
      ["m5"],
    ]);
    expect(
      Object.keys(readCatalog(made.config, made.dir, "es-ES")),
    ).toHaveLength(5);
  });
});

describe("before spending", () => {
  it("prints the plan and the estimate, and sends nothing, with --dry-run", async () => {
    const made = project();
    provider();
    await translate(made, { dryRun: true });

    expect(requests).toHaveLength(0);
    expect(logged("Planned work:")).toBe(true);
    expect(logged(/es-ES\s+3 messages/)).toBe(true);
    expect(logged(/fr-FR\s+3 messages/)).toBe(true);
    expect(logged("fake:model-a [fake], thinking off")).toBe(true);
    expect(logged(/Estimate: 6 messages . 2 requests/)).toBe(true);
    expect(fileExists(made.dir, "i18n/catalog/es-ES.json")).toBe(false);
    expect(prompt.asked).toHaveLength(0);
  });

  it("asks before it starts, and sends nothing when the answer is no", async () => {
    const made = project();
    provider();
    prompt.answer = "n";
    await translate(made, {});

    expect(prompt.asked).toHaveLength(1);
    expect(prompt.asked[0]).toContain("Proceed?");
    expect(requests).toHaveLength(0);
    expect(logged("nothing was translated or spent")).toBe(true);
    expect(fileExists(made.dir, "i18n/catalog/es-ES.json")).toBe(false);
  });

  it.each([["y"], ["Y"], ["yes"], [" yes "]])(
    "goes ahead when the answer is %j",
    async (answer) => {
      const made = project();
      provider();
      prompt.answer = answer;
      await translate(made, { locales: ["es-ES"] });
      expect(requests).toHaveLength(1);
    },
  );

  it.each([[""], ["no"], ["yep"], ["maybe"]])(
    "stops when the answer is %j",
    async (answer) => {
      const made = project();
      provider();
      prompt.answer = answer;
      await translate(made, { locales: ["es-ES"] });
      expect(requests).toHaveLength(0);
    },
  );

  it("does not ask with --yes", async () => {
    const made = project();
    provider();
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(prompt.asked).toHaveLength(0);
  });
});

describe("the prompt", () => {
  it("is, for an English source, exactly this", async () => {
    // The whole system prompt, written out. Translation quality depends on
    // this text, and so does prompt caching, so a change to it should be a
    // decision and never a side effect.
    const made = project();
    provider();
    await translate(made, { yes: true, locales: ["es-ES"] });
    const spanish = languageLabel("es-ES");
    expect(calls()[0].system).toBe(
      [
        `You are the translation engine for a web application. Translate user-interface strings from English (en-US) into ${spanish} (es-ES).`,
        "",
        'Input: a JSON array of objects with "id", "message", and sometimes "context".',
        "Output: ONLY a JSON object mapping every input id to its translated string — no commentary, no code fences, no ids missing.",
        "",
        "Message format rules — these are structural tokens, not text:",
        "- {name} placeholders must appear in the translation exactly as written, character for character.",
        `- <tag>...</tag> pairs wrap the corresponding words. Keep tag names unchanged, reposition them as ${spanish} grammar requires, and keep self-closing tags like <br/>.`,
        `- Plural blocks look like {name, plural, one {text} other {text}}. Keep the outer structure and the argument name; translate only the branch text; use the plural categories ${spanish} grammar actually requires (always include "other"); # renders the number — keep it where the number belongs.`,
        "- Backslash escapes (\\{ \\< \\\\ \\#) must stay escaped.",
        "",
        "Translation guidance:",
        `- These are concise UI strings for professional software. Match the register, capitalization, and length conventions of high-quality ${spanish} interfaces.`,
        '- "context" disambiguates meaning ("Wire" as in a wire transfer, not a cable). Follow it; never translate it or echo it into the output.',
        "- Keep product names, brand names, and technical identifiers in their original form.",
        `- TRANSLATE ordinary UI vocabulary (module, admin, mailbox, settings) into natural ${spanish} — leaving such words in English is wrong unless the glossary says to keep them.`,
        "- Be terminologically consistent: once you render a recurring term one way, use exactly that rendering in every string of this task, including loanword spellings.",
        "- Prefer natural phrasing over literal word order.",
        "",
        "About this application:",
        "Acme Dashboard, internal finance tooling.",
        "",
        "Terminology glossary — follow these rulings exactly:",
        '- "book": record a transaction, never a publication',
        '- "Acme": keep untranslated',
      ].join("\n"),
    );
  });

  it("names the language the source is written in", async () => {
    const made = project(MANIFEST, translation(), ["en-US", "es-ES"], "fr-FR");
    provider();
    await translate(made);

    const [english, spanish] = calls();
    expect(english.system).toContain(
      `from French (fr-FR) into ${languageLabel("en-US")} (en-US).`,
    );
    expect(spanish.system).toContain(
      `from French (fr-FR) into ${languageLabel("es-ES")} (es-ES).`,
    );
    expect(spanish.system).toContain("leaving such words in French is wrong");
    // Nothing in a French project's prompt calls the source English.
    expect(spanish.system).not.toContain("from English");
    expect(spanish.system).not.toContain("in English");
  });

  it("names the language of a source locale that has a script and a region", async () => {
    const made = project(MANIFEST, translation(), ["en-US"], "zh-Hant-TW");
    provider();
    await translate(made);
    expect(calls()[0].system).toContain("from Chinese (zh-Hant-TW) into");
    expect(calls()[0].system).toContain(
      "leaving such words in Chinese is wrong",
    );
  });

  it("names the target language", async () => {
    const made = project();
    provider();
    await translate(made);
    const [spanish, french] = calls();
    expect(spanish.system).toContain(`into ${languageLabel("es-ES")} (es-ES)`);
    expect(french.system).toContain(`into ${languageLabel("fr-FR")} (fr-FR)`);
  });

  it("carries the app context and every glossary entry", async () => {
    const made = project();
    provider();
    await translate(made, { yes: true, locales: ["es-ES"] });
    const { system } = calls()[0];
    expect(system).toContain(
      "About this application:\nAcme Dashboard, internal finance tooling.",
    );
    expect(system).toContain("Terminology glossary");
    expect(system).toContain(
      '- "book": record a transaction, never a publication',
    );
    expect(system).toContain('- "Acme": keep untranslated');
  });

  it("leaves those sections out when the config has neither", async () => {
    const made = project(
      MANIFEST,
      translation({ appContext: "", glossary: {} }),
    );
    provider();
    await translate(made, { yes: true, locales: ["es-ES"] });
    const { system } = calls()[0];
    expect(system).not.toContain("About this application");
    expect(system).not.toContain("Terminology glossary");
  });

  it("explains the message format", async () => {
    const made = project();
    provider();
    await translate(made, { yes: true, locales: ["es-ES"] });
    const { system } = calls()[0];
    expect(system).toContain(
      "{name} placeholders must appear in the translation exactly",
    );
    expect(system).toContain("<tag>...</tag>");
    expect(system).toContain("plural");
  });

  it("sends each message with its id, and its context when it has one", async () => {
    const made = project();
    provider();
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(calls()[0].items).toEqual([
      { id: "h1", message: "Save" },
      { id: "h2", message: "Wire", context: "wire as in wire request" },
      { id: "h3", message: "Hello {name}" },
    ]);
  });

  it("sends the same system prompt for every batch of a locale, so it can be cached", async () => {
    const manifest: Manifest = {};
    for (let i = 1; i <= 4; i++)
      manifest[`m${i}`] = { message: `Message ${i}`, origins: ["src/a.tsx:1"] };
    const made = project(manifest);
    provider();
    await translate(made, { yes: true, locales: ["es-ES"], batchSize: 2 });
    const [first, second] = calls();
    expect(second.system).toBe(first.system);
  });
});

describe("answers it cannot use", () => {
  it("asks once more for a translation that lost a placeholder", async () => {
    const made = project();
    provider({
      translate: (item, call, attempt) =>
        item.id === "h3" && attempt === 1 ? "Hola" : labelled(item, call),
    });
    await translate(made, { yes: true, locales: ["es-ES"] });

    const [first, retry] = calls();
    expect(calls()).toHaveLength(2);
    expect(first.items.map((item) => item.id)).toEqual(["h1", "h2", "h3"]);
    // Only the one that failed is sent again, with a note saying why.
    expect(retry.items.map((item) => item.id)).toEqual(["h3"]);
    expect(retry.user).toContain("missing or structurally invalid");
    expect(readCatalog(made.config, made.dir, "es-ES").h3).toBe(
      "[es-ES] Hello {name}",
    );
    expect(process.exitCode).toBeUndefined();
  });

  it("skips it when the second answer is no better, and keeps it out of the catalog", async () => {
    const made = project();
    provider({
      translate: (item, call) =>
        item.id === "h3" ? "Hola {nombre}" : labelled(item, call),
    });
    await translate(made, { yes: true, locales: ["es-ES"] });

    expect(calls()).toHaveLength(2);
    expect(readCatalog(made.config, made.dir, "es-ES")).toEqual({
      h1: "[es-ES] Save",
      h2: "[es-ES] Wire",
    });
    expect(logged("1 message(s) skipped:")).toBe(true);
    expect(
      logged(
        "es-ES h3: translation missing or structurally invalid after retry",
      ),
    ).toBe(true);
    expect(logged(/Done: 2\/3 translated/)).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  it.each([
    ["an added tag", "<bold>Hola</bold> {name}"],
    ["broken syntax", "Hola {name"],
    ["an empty string", "   "],
  ])("treats %s the same way", async (_name, bad) => {
    const made = project();
    provider({
      translate: (item, call) =>
        item.id === "h3" ? bad : labelled(item, call),
    });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(readCatalog(made.config, made.dir, "es-ES").h3).toBeUndefined();
    expect(process.exitCode).toBe(1);
  });

  it("asks once more for an id the answer left out", async () => {
    const made = project();
    provider({
      translate: (item, call, attempt) =>
        item.id === "h2" && attempt === 1 ? undefined : labelled(item, call),
    });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(calls()).toHaveLength(2);
    expect(calls()[1].items.map((item) => item.id)).toEqual(["h2"]);
    expect(readCatalog(made.config, made.dir, "es-ES").h2).toBe("[es-ES] Wire");
  });

  it("reads an answer wrapped in a code fence or commentary", async () => {
    const made = project();
    provider({
      wrap: (answer) =>
        "Here are the translations:\n```json\n" + answer + "\n```\nDone.",
    });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(calls()).toHaveLength(1);
    expect(Object.keys(readCatalog(made.config, made.dir, "es-ES"))).toEqual([
      "h1",
      "h2",
      "h3",
    ]);
  });

  it("gives up on an answer that is not JSON at all", async () => {
    const made = project();
    provider({ wrap: () => "I cannot help with that." });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(calls()).toHaveLength(2);
    expect(readCatalog(made.config, made.dir, "es-ES")).toEqual({});
    expect(logged("3 message(s) skipped:")).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  it("reports a refusal without asking again", async () => {
    const made = project();
    provider({ reply: () => finished("content_filter") });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(calls()).toHaveLength(1);
    expect(logged("es-ES h1: model refused the request")).toBe(true);
    expect(fileExists(made.dir, "i18n/catalog/es-ES.json")).toBe(false);
    expect(process.exitCode).toBe(1);
  });

  it("reports a cut-off answer and says how to avoid it", async () => {
    const made = project();
    provider({ reply: () => finished("length") });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(calls()).toHaveLength(1);
    expect(
      logged(
        /es-ES h1: output truncated .* raise translation\.maxTokens or lower batchSize/,
      ),
    ).toBe(true);
    expect(process.exitCode).toBe(1);
  });
});

describe("network trouble", () => {
  it("tries a failed request once more", async () => {
    const made = project();
    provider({
      reply: (_call, attempt) =>
        attempt === 1
          ? text("server exploded", 500, "Server Error")
          : undefined,
    });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(calls()).toHaveLength(2);
    expect(Object.keys(readCatalog(made.config, made.dir, "es-ES"))).toEqual([
      "h1",
      "h2",
      "h3",
    ]);
    expect(process.exitCode).toBeUndefined();
  });

  it("reports the error when it fails twice", async () => {
    const made = project();
    provider({ reply: () => text("server exploded", 500, "Server Error") });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(calls()).toHaveLength(2);
    expect(logged("es-ES h1: fake 500 Server Error: server exploded")).toBe(
      true,
    );
    expect(process.exitCode).toBe(1);
  });

  it("keeps what earlier batches translated when a later one fails", async () => {
    const manifest: Manifest = {};
    for (let i = 1; i <= 4; i++)
      manifest[`m${i}`] = { message: `Message ${i}`, origins: ["src/a.tsx:1"] };
    const made = project(manifest);
    provider({
      reply: (call) =>
        call.items[0].id === "m3"
          ? text("server exploded", 500, "Server Error")
          : undefined,
    });
    await translate(made, { yes: true, locales: ["es-ES"], batchSize: 2 });
    expect(readCatalog(made.config, made.dir, "es-ES")).toEqual({
      m1: "[es-ES] Message 1",
      m2: "[es-ES] Message 2",
    });
    expect(
      logged('Re-run "glotforge translate" to retry the skipped messages.'),
    ).toBe(true);
  });
});

describe("per-locale settings", () => {
  const overrides = { "fr-FR": { model: "fake:model-b", thinking: true } };
  const byLocale = () =>
    Object.fromEntries(calls().map((call) => [call.locale, call.body]));

  it("runs each locale on its own model and thinking", async () => {
    const made = project(MANIFEST, translation({ overrides }));
    provider();
    await translate(made);
    const sent = byLocale();
    expect(sent["es-ES"].model).toBe("model-a");
    expect(sent["es-ES"].reasoning_effort).toBeUndefined();
    expect(sent["fr-FR"].model).toBe("model-b");
    expect(sent["fr-FR"].reasoning_effort).toBe("medium");
  });

  it("lets --model replace every locale's model", async () => {
    const made = project(MANIFEST, translation({ overrides }));
    provider();
    await translate(made, { yes: true, model: "fake:model-b" });
    const sent = byLocale();
    expect(sent["es-ES"].model).toBe("model-b");
    expect(sent["fr-FR"].model).toBe("model-b");
  });

  it("lets --no-thinking and --thinking replace every locale's setting", async () => {
    const off = project(MANIFEST, translation({ overrides }));
    provider();
    await translate(off, { yes: true, noThinking: true });
    expect(byLocale()["fr-FR"].reasoning_effort).toBeUndefined();
    resetNetwork();

    const on = project(MANIFEST, translation({ overrides }));
    provider();
    await translate(on, { yes: true, forceThinking: true });
    expect(byLocale()["es-ES"].reasoning_effort).toBe("medium");
  });

  it("sends the effort it is given, from the config or the command line", async () => {
    const fromConfig = project(MANIFEST, translation({ effort: "low" }));
    provider();
    await translate(fromConfig, { yes: true, locales: ["es-ES"] });
    expect(calls()[0].body.reasoning_effort).toBe("low");
    resetNetwork();

    const fromFlag = project(MANIFEST, translation({ effort: "low" }));
    provider();
    await translate(fromFlag, {
      yes: true,
      locales: ["es-ES"],
      effort: "high",
    });
    expect(calls()[0].body.reasoning_effort).toBe("high");
  });

  it("keeps thinking on at the highest efforts, and says so", async () => {
    const made = project();
    provider();
    await translate(made, { yes: true, locales: ["es-ES"], effort: "max" });
    expect(
      warnings.some((line) =>
        line.includes('thinking cannot be disabled at effort "max"'),
      ),
    ).toBe(true);
    // This provider has no level above high.
    expect(calls()[0].body.reasoning_effort).toBe("high");
  });

  it("shows each locale's settings in the plan", async () => {
    const made = project(MANIFEST, translation({ overrides }));
    provider();
    await translate(made, { dryRun: true });
    expect(logged("fake:model-a [fake], thinking off")).toBe(true);
    expect(logged("fake:model-b [fake], thinking on")).toBe(true);
  });
});

describe("a model that cannot stop thinking", () => {
  const opus = (overrides: Record<string, unknown> = {}) =>
    project(MANIFEST, translation({ model: "claude-opus-5-5", ...overrides }), [
      "es-ES",
    ]);

  /** Stand in for Anthropic: a count for the estimate, then the answers. */
  function claude(): void {
    vi.stubEnv("ANTHROPIC_TRANSLATION_KEY", "anthropic-test-key");
    respond("count_tokens", () => json({ input_tokens: 120 }));
    respond("/v1/messages", (request) => {
      const user = (request.body as { messages: { content: string }[] })
        .messages[0].content;
      const items = JSON.parse(
        user.slice(0, user.lastIndexOf("]") + 1),
      ) as Item[];
      const answer = Object.fromEntries(
        items.map((item) => [item.id, `[es] ${item.message}`]),
      );
      return json({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [{ type: "text", text: JSON.stringify(answer) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 50 },
      });
    });
  }

  const sent = () =>
    requests.filter((request) => !request.url.includes("count_tokens"))[0]
      .body as Record<string, unknown>;
  const warned = (fragment: string) =>
    warnings.some((line) => line.includes(fragment));

  it("keeps thinking on at medium effort when thinking is switched off, and says so", async () => {
    const made = opus({ thinking: false });
    claude();
    await translate(made);

    expect(
      warned(
        'es-ES: Claude Opus 5.5 cannot run with thinking off — keeping thinking on at effort "medium".',
      ),
    ).toBe(true);
    expect(
      logged("Claude Opus 5.5 [anthropic], thinking on, effort medium"),
    ).toBe(true);
    expect(sent().model).toBe("claude-opus-5-5");
    expect(sent().thinking).toBeUndefined();
    expect(sent().output_config).toEqual({ effort: "medium" });
    expect(readCatalog(made.config, made.dir, "es-ES").h1).toBe("[es] Save");
  });

  it("does the same for --no-thinking, and leaves an effort that was chosen alone", async () => {
    const made = opus({ thinking: true });
    claude();
    await translate(made, { yes: true, noThinking: true, effort: "low" });

    expect(warned('keeping thinking on at effort "low"')).toBe(true);
    expect(sent().thinking).toBeUndefined();
    expect(sent().output_config).toEqual({ effort: "low" });
  });

  it("says nothing and sends no effort when thinking was left on", async () => {
    const made = opus({ thinking: true });
    claude();
    await translate(made);

    expect(warned("cannot run with thinking off")).toBe(false);
    expect(sent().thinking).toBeUndefined();
    expect(sent().output_config).toBeUndefined();
  });
});

describe("language weights in the estimate", () => {
  /** The output figure of the Estimate line. */
  const estimatedOutput = () => {
    const line = logs.find((entry) => entry.includes("Estimate:")) ?? "";
    return Number(/~([\d.,\s]+) output/.exec(line)?.[1].replace(/\D/g, ""));
  };
  /** What the estimate should say for the three messages of MANIFEST, thinking off. */
  const expectedOutput = (tokensPerSourceChar: number) =>
    Math.round(
      ("Save".length + "Wire".length + "Hello {name}".length) *
        tokensPerSourceChar +
        3 * 15.5,
    );

  it("weighs the output for the target language, and shows the weight", async () => {
    const made = project(MANIFEST, translation(), ["es-ES", "zh-CN"]);
    provider();
    await translate(made, { dryRun: true });

    expect(
      logged(
        "Language weights (output tokens against the same text in the source language):",
      ),
    ).toBe(true);
    // An unmeasured provider gets the average of the measured tokenizers.
    const spanish = languageWeight("en-US", "es-ES", null)!;
    const chinese = languageWeight("en-US", "zh-CN", null)!;
    expect(logged(`  es-ES    ${spanish.factor.toFixed(2)}×  base table`)).toBe(
      true,
    );
    expect(logged(`  zh-CN    ${chinese.factor.toFixed(2)}×  base table`)).toBe(
      true,
    );
    expect(estimatedOutput()).toBe(
      expectedOutput(spanish.tokensPerSourceChar) +
        expectedOutput(chinese.tokensPerSourceChar),
    );
  });

  it("adds an allowance for thinking when thinking is on, as one figure", async () => {
    const made = project(MANIFEST, translation({ thinking: true }), ["es-ES"]);
    provider();
    await translate(made, { dryRun: true });

    // A model nobody has measured is allowed 120 tokens of thinking a message.
    const answer = expectedOutput(
      languageWeight("en-US", "es-ES", null)!.tokensPerSourceChar,
    );
    expect(estimatedOutput()).toBe(answer + 3 * 120);
    expect(logs.find((entry) => entry.includes("Estimate:"))).not.toContain(
      " to ",
    );
  });

  it("uses the allowance measured for the model, where there is one", async () => {
    vi.stubEnv("ANTHROPIC_TRANSLATION_KEY", "anthropic-test-key");
    respond("count_tokens", () => json({ input_tokens: 120 }));
    const weight = (model: string) =>
      languageWeight(
        "en-US",
        "es-ES",
        model === "claude-haiku-4-5" ? model : "claude-opus-5-5",
      )!;
    const estimateOn = async (model: string) => {
      const made = project(MANIFEST, translation({ model, thinking: true }), [
        "es-ES",
      ]);
      await translate(made, { dryRun: true });
      return (
        estimatedOutput() - expectedOutput(weight(model).tokensPerSourceChar)
      );
    };

    // Measured on real runs: Opus 5.5 thinks little, Opus 5 and Sonnet 5 a lot.
    expect(await estimateOn("claude-opus-5-5")).toBe(3 * 10);
    expect(await estimateOn("claude-opus-5")).toBe(3 * 100);
    expect(await estimateOn("claude-sonnet-5")).toBe(3 * 115);
    // Not measured, so the cautious default.
    expect(await estimateOn("claude-haiku-5-5")).toBe(3 * 120);
  });

  it("uses the tokenizer the config names for a model", async () => {
    const made = project(
      MANIFEST,
      translation({
        models: {
          "fake:model-a": {
            inputPerMTok: 1,
            outputPerMTok: 2,
            tokenizer: "o200k_base",
          },
        },
      }),
      ["es-ES"],
    );
    provider();
    await translate(made, { dryRun: true });
    expect(estimatedOutput()).toBe(
      expectedOutput(
        languageWeight("en-US", "es-ES", "o200k_base")!.tokensPerSourceChar,
      ),
    );
  });

  it("refuses a tokenizer that was never measured", async () => {
    const made = project(
      MANIFEST,
      translation({
        models: {
          "fake:model-a": {
            inputPerMTok: 1,
            outputPerMTok: 2,
            tokenizer: "made-up",
          },
        },
      }),
      ["es-ES"],
    );
    provider();
    await expect(translate(made, { dryRun: true })).rejects.toThrow(
      'tokenizer "made-up" has not been measured',
    );
  });

  it("leans on what the project has already translated", async () => {
    const long = "word ".repeat(1000).trim();
    const made = project(
      { ...MANIFEST, big: { message: long, origins: ["src/app/home.tsx:20"] } },
      translation(),
      ["es-ES"],
    );
    // The project's own Spanish runs exactly twice as long as its source.
    writeCatalog(made.config, made.dir, "es-ES", { big: `${long} ${long}` });
    provider();
    await translate(made, { dryRun: true });

    const sample = {
      sourceChars: long.length,
      targetChars: long.length * 2 + 1,
    };
    const weight = languageWeight("en-US", "es-ES", null, sample)!;
    expect(weight.projectShare).toBeGreaterThan(0.45);
    expect(
      logged(`${Math.round(weight.projectShare * 100)}% from this project`),
    ).toBe(true);
    expect(estimatedOutput()).toBe(expectedOutput(weight.tokensPerSourceChar));
  });

  it("falls back to the source length for a language with no weight, and says so", async () => {
    const made = project(MANIFEST, translation(), ["la-VA"]);
    provider();
    await translate(made, { dryRun: true });

    expect(
      logged(
        "  la-VA     none   no FLORES-200 match, so estimated from the source length alone",
      ),
    ).toBe(true);
    const flat = (message: string) => Math.ceil(message.length / 3.6);
    expect(estimatedOutput()).toBe(
      Math.round(flat("Save") + flat("Wire") + flat("Hello {name}") + 3 * 15.5),
    );
  });
});

describe("an input count that fails", () => {
  const made = () =>
    project(
      MANIFEST,
      translation({ model: "claude-opus-5-5", thinking: true }),
      ["es-ES"],
    );
  const NOTE = "(Input tokens could not be counted:";

  it("says the input figure is a guess, with the reason, and still estimates", async () => {
    vi.stubEnv("ANTHROPIC_TRANSLATION_KEY", "anthropic-test-key");
    respond("count_tokens", () =>
      json(
        {
          type: "error",
          error: { type: "authentication_error", message: "invalid test key" },
        },
        401,
      ),
    );
    await translate(made(), { dryRun: true });

    const note = logs.find((line) => line.startsWith(NOTE)) ?? "";
    expect(note).toContain("invalid test key");
    expect(note.endsWith(". The input figure is a rough guess.)")).toBe(true);
    expect(logged(/Estimate: 3 messages · 1 requests · ~\d/)).toBe(true);
  });

  it("says nothing when the count works", async () => {
    vi.stubEnv("ANTHROPIC_TRANSLATION_KEY", "anthropic-test-key");
    respond("count_tokens", () => json({ input_tokens: 120 }));
    await translate(made(), { dryRun: true });

    expect(logs.some((line) => line.startsWith(NOTE))).toBe(false);
    expect(logged("~120 input")).toBe(true);
  });
});

describe("cost", () => {
  const usage = { prompt_tokens: 1000, completion_tokens: 500 };

  it("is worked out from the tokens the provider reports and the configured prices", async () => {
    const made = project();
    provider({ usage });
    await translate(made);
    // Two requests on model-a: (1000 x $1 + 500 x $2) per million, twice.
    expect(logged("actual cost $0.0040")).toBe(true);
    expect(logged(/2.?000 input \+ 1.?000 output tokens/)).toBe(true);
  });

  it("prices each locale at its own model's rates", async () => {
    const made = project(
      MANIFEST,
      translation({ overrides: { "fr-FR": { model: "fake:model-b" } } }),
    );
    provider({ usage });
    await translate(made);
    // model-a: $0.0020, model-b: (1000 x $3 + 500 x $4) per million = $0.0050.
    expect(logged("actual cost $0.0070")).toBe(true);
  });

  it("counts the tokens of a retry too", async () => {
    const made = project();
    provider({
      usage,
      translate: (item, call, attempt) =>
        item.id === "h3" && attempt === 1 ? "Hola" : labelled(item, call),
    });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(logged("actual cost $0.0040")).toBe(true);
  });

  it("reports $0 with a warning for a model with no price", async () => {
    const made = project(
      MANIFEST,
      translation({ model: "fake:model-unpriced" }),
    );
    provider({ usage });
    await translate(made, { yes: true, locales: ["es-ES"] });
    expect(
      warnings.some((line) =>
        line.includes('no pricing for "fake:model-unpriced"'),
      ),
    ).toBe(true);
    expect(logged("actual cost $0.0000")).toBe(true);
  });
});
