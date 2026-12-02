import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runExtract } from "../../src/cli/extract";
import { HELP, parseArgs, run } from "../../src/cli/main";
import { computeStatus, printStatus } from "../../src/cli/status";
import { runTranslate } from "../../src/cli/translate";
import { runVoice } from "../../src/cli/voice";
import {
  configFile,
  fileExists,
  makeProject,
  readFile,
  removeProjects,
  writeFile,
} from "../helpers/project";

/**
 * The command line: which command runs, and which option each flag
 * becomes. The commands themselves are replaced with recorders here, so
 * a test sees exactly what a command was handed without running it.
 */

vi.mock("../../src/cli/extract", () => ({ runExtract: vi.fn() }));
vi.mock("../../src/cli/translate", () => ({
  runTranslate: vi.fn(async () => undefined),
}));
vi.mock("../../src/cli/voice", () => ({
  runVoice: vi.fn(async () => undefined),
}));
vi.mock("../../src/cli/status", () => ({
  computeStatus: vi.fn(),
  printStatus: vi.fn(),
}));

/** Thrown in place of ending the process, so a test can see the exit code. */
class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

let logs: string[] = [];
let errors: string[] = [];

beforeEach(() => {
  logs = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((line?: unknown) => {
    logs.push(String(line));
  });
  vi.spyOn(console, "error").mockImplementation((line?: unknown) => {
    errors.push(String(line));
  });
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Exit(code ?? 0);
  }) as never);
});

afterEach(() => {
  removeProjects();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("GLOTFORGE_TEST_MAIN_")) delete process.env[name];
  }
});

/** A project with a config, ready for any command. */
const project = () => makeProject(configFile({ locales: ["es-ES", "fr-FR"] }));

const logged = (fragment: string) =>
  logs.some((line) => line.includes(fragment));

describe("parseArgs", () => {
  it("reads the command and its flags", () => {
    const parsed = parseArgs(["translate", "--locale", "es-ES", "--force"]);
    expect(parsed.command).toBe("translate");
    expect(parsed.flags.get("locale")).toEqual(["es-ES"]);
    expect([...parsed.booleans]).toEqual(["force"]);
  });

  it("collects comma-separated and repeated values into one list", () => {
    const parsed = parseArgs([
      "translate",
      "--locale",
      "es-ES,fr-FR",
      "--locale",
      "ja-JP",
    ]);
    expect(parsed.flags.get("locale")).toEqual(["es-ES", "fr-FR", "ja-JP"]);
  });

  it("trims list values and drops empty ones", () => {
    expect(
      parseArgs(["translate", "--locale", " es-ES , ,fr-FR "]).flags.get(
        "locale",
      ),
    ).toEqual(["es-ES", "fr-FR"]);
  });

  it.each([
    ["force"],
    ["yes"],
    ["dry-run"],
    ["no-thinking"],
    ["thinking"],
    ["sync"],
    ["prune"],
    ["json"],
    ["help"],
  ])("reads --%s as a switch that takes no value", (flag) => {
    const parsed = parseArgs(["translate", `--${flag}`, "--locale", "es-ES"]);
    expect(parsed.booleans.has(flag)).toBe(true);
    expect(parsed.flags.get("locale")).toEqual(["es-ES"]);
  });

  it("reads -y as --yes", () => {
    expect(parseArgs(["voice", "-y"]).booleans.has("yes")).toBe(true);
  });

  it("means help when no command is given", () => {
    expect(parseArgs([]).command).toBe("help");
    const flagFirst = parseArgs(["--help"]);
    expect(flagFirst.command).toBe("help");
    expect(flagFirst.booleans.has("help")).toBe(true);
  });

  it("ignores stray words", () => {
    const parsed = parseArgs(["status", "extra", "words"]);
    expect(parsed.command).toBe("status");
    expect(parsed.flags.size).toBe(0);
  });

  it("refuses a flag that is missing its value", () => {
    expect(() => parseArgs(["translate", "--model"])).toThrow(new Exit(2));
    expect(errors).toEqual(["Flag --model requires a value."]);
    expect(() => parseArgs(["translate", "--model", "--force"])).toThrow(
      new Exit(2),
    );
  });
});

describe("help", () => {
  it("is printed when no command is given, without needing a config", async () => {
    await run([], makeProject());
    expect(logs).toEqual([HELP]);
  });

  it("is printed for --help, alone or after a command, and nothing runs", async () => {
    await run(["--help"], makeProject());
    await run(["translate", "--help"], makeProject());
    expect(logs).toEqual([HELP, HELP]);
    expect(runTranslate).not.toHaveBeenCalled();
  });

  it("describes translate by the configured model, not by one provider", () => {
    expect(HELP).toContain(
      "translate   Fill missing catalog entries with the configured model (Claude by default, thinking on)",
    );
    expect(HELP).not.toContain("via the Claude API");
  });

  it("lists every command", () => {
    for (const command of ["init", "extract", "translate", "voice", "status"]) {
      expect(HELP).toMatch(new RegExp(`^  ${command}\\s`, "m"));
    }
  });
});

describe("init", () => {
  it("creates the config, the catalog folder and an empty manifest", async () => {
    const dir = makeProject();
    await run(["init"], dir);

    expect(JSON.parse(readFile(dir, "i18n.config.json"))).toEqual({
      locales: ["es-ES", "fr-FR", "pt-BR", "id-ID", "ja-JP", "ko-KR"],
      sourceLocale: "en-US",
      include: ["src/**/*.{ts,tsx,js,jsx}"],
      exclude: [],
      catalogDir: "i18n",
      translation: {
        model: "claude-opus-5-5",
        batchSize: 20,
        appContext: expect.stringContaining("Describe the app here"),
        glossary: { Acme: "keep untranslated (product name)" },
      },
    });
    expect(readFile(dir, "i18n.config.json").endsWith("}\n")).toBe(true);
    expect(fileExists(dir, "i18n/catalog")).toBe(true);
    expect(readFile(dir, "i18n/messages.json")).toBe("{}\n");
    expect(logged("Created i18n.config.json")).toBe(true);
  });

  it("leaves an existing config and manifest as they are", async () => {
    const dir = makeProject({
      "i18n.config.json": '{ "locales": ["de-DE"] }',
      "i18n/messages.json": '{ "h1": { "message": "Save", "origins": [] } }',
    });
    await run(["init"], dir);
    expect(readFile(dir, "i18n.config.json")).toBe('{ "locales": ["de-DE"] }');
    expect(readFile(dir, "i18n/messages.json")).toContain('"Save"');
    expect(logged("already exists")).toBe(true);
  });
});

describe("running a command", () => {
  it("says how to start when there is no config", async () => {
    await expect(run(["extract"], makeProject())).rejects.toThrow(
      /run "glotforge init"/,
    );
    expect(runExtract).not.toHaveBeenCalled();
  });

  it("refuses a command it does not know, and shows the help", async () => {
    await expect(run(["transalte"], project())).rejects.toThrow(new Exit(2));
    expect(errors[0]).toContain('Unknown command "transalte".');
    expect(logs).toEqual([HELP]);
  });

  it("loads the app's env files before the command runs", async () => {
    const dir = project();
    writeFile(dir, ".env", "GLOTFORGE_TEST_MAIN_KEY=from-env-file\n");
    vi.mocked(runTranslate).mockImplementationOnce(async () => {
      expect(process.env.GLOTFORGE_TEST_MAIN_KEY).toBe("from-env-file");
    });
    await run(["translate"], dir);
    expect(runTranslate).toHaveBeenCalledTimes(1);
  });
});

describe("extract", () => {
  const summary = {
    filesScanned: 3,
    totalMessages: 5,
    added: ["a", "b"],
    removed: ["c"],
    diagnostics: [{ file: "src/a.tsx", line: 2, problem: "empty <Trans>" }],
    missingPerLocale: { "es-ES": 2, "fr-FR": 0 },
    scoped: true,
  };

  it("passes --include and --exclude through", async () => {
    vi.mocked(runExtract).mockReturnValue(summary);
    const dir = project();
    await run(
      ["extract", "--include", "src/a/**,src/b/**", "--exclude", "src/a/x.tsx"],
      dir,
    );
    expect(runExtract).toHaveBeenCalledWith(
      expect.objectContaining({ locales: ["es-ES", "fr-FR"] }),
      dir,
      {
        include: ["src/a/**", "src/b/**"],
        exclude: ["src/a/x.tsx"],
      },
    );
  });

  it("passes neither when neither is given", async () => {
    vi.mocked(runExtract).mockReturnValue(summary);
    const dir = project();
    await run(["extract"], dir);
    expect(runExtract).toHaveBeenCalledWith(expect.anything(), dir, {
      include: undefined,
      exclude: undefined,
    });
  });

  it("prints what it found, the gaps and the warnings", async () => {
    vi.mocked(runExtract).mockReturnValue(summary);
    await run(["extract"], project());
    expect(logged("Scanned 3 files (scoped run)")).toBe(true);
    expect(logged("5 messages, 2 new, 1 removed")).toBe(true);
    expect(logged("  es-ES: 2 missing translations")).toBe(true);
    // A complete locale is not listed.
    expect(logged("fr-FR:")).toBe(false);
    expect(logged("1 warning(s):")).toBe(true);
    expect(logged("  src/a.tsx:2 empty <Trans>")).toBe(true);
    expect(logged('Run "glotforge translate" to fill the gaps.')).toBe(true);
  });

  it("says nothing about gaps or warnings when there are none", async () => {
    vi.mocked(runExtract).mockReturnValue({
      ...summary,
      scoped: false,
      diagnostics: [],
      missingPerLocale: { "es-ES": 0, "fr-FR": 0 },
    });
    await run(["extract"], project());
    expect(logged("Scanned 3 files —")).toBe(true);
    expect(logged("warning(s)")).toBe(false);
    expect(logged("glotforge translate")).toBe(false);
  });
});

describe("translate", () => {
  it("hands every flag to its option", async () => {
    const dir = project();
    await run(
      [
        "translate",
        "--locale",
        "es-ES,fr-FR",
        "--include",
        "src/app/**",
        "--exclude",
        "src/app/legacy/**",
        "--force",
        "--dry-run",
        "--no-thinking",
        "--effort",
        "high",
        "--model",
        "openai:gpt-5.2",
        "--batch-size",
        "5",
      ],
      dir,
    );
    expect(runTranslate).toHaveBeenCalledTimes(1);
    expect(runTranslate).toHaveBeenCalledWith(
      expect.objectContaining({ catalogDir: "i18n" }),
      dir,
      {
        locales: ["es-ES", "fr-FR"],
        include: ["src/app/**"],
        exclude: ["src/app/legacy/**"],
        force: true,
        yes: false,
        dryRun: true,
        noThinking: true,
        forceThinking: false,
        effort: "high",
        model: "openai:gpt-5.2",
        batchSize: 5,
      },
    );
  });

  it("leaves every option off or unset when no flag is given", async () => {
    const dir = project();
    await run(["translate"], dir);
    expect(runTranslate).toHaveBeenCalledWith(expect.anything(), dir, {
      locales: undefined,
      include: undefined,
      exclude: undefined,
      force: false,
      yes: false,
      dryRun: false,
      noThinking: false,
      forceThinking: false,
      effort: undefined,
      model: undefined,
      batchSize: undefined,
    });
  });

  it("reads --thinking, --yes and -y", async () => {
    const dir = project();
    await run(["translate", "--thinking", "--yes"], dir);
    await run(["translate", "-y"], dir);
    const [first, second] = vi
      .mocked(runTranslate)
      .mock.calls.map((call) => call[2]);
    expect(first).toMatchObject({
      forceThinking: true,
      noThinking: false,
      yes: true,
    });
    expect(second).toMatchObject({ yes: true });
  });
});

describe("voice", () => {
  it("hands every flag to its option", async () => {
    const dir = project();
    await run(
      ["voice", "--locale", "es-ES", "--force", "--dry-run", "--yes"],
      dir,
    );
    expect(runVoice).toHaveBeenCalledWith(
      expect.objectContaining({ catalogDir: "i18n" }),
      dir,
      {
        sync: false,
        prune: false,
        locales: ["es-ES"],
        force: true,
        yes: true,
        dryRun: true,
      },
    );
  });

  it("reads --sync and --prune", async () => {
    const dir = project();
    await run(["voice", "--sync"], dir);
    await run(["voice", "--prune", "-y"], dir);
    const [sync, prune] = vi.mocked(runVoice).mock.calls.map((call) => call[2]);
    expect(sync).toMatchObject({ sync: true, prune: false, yes: false });
    expect(prune).toMatchObject({ sync: false, prune: true, yes: true });
  });
});

describe("status", () => {
  const summary = {
    totalMessages: 4,
    locales: [],
    voicedMessages: 0,
    voice: [],
  };

  it("prints the readable report by default", async () => {
    vi.mocked(computeStatus).mockReturnValue(summary);
    const dir = project();
    await run(["status"], dir);
    expect(computeStatus).toHaveBeenCalledWith(expect.anything(), dir);
    expect(printStatus).toHaveBeenCalledWith(summary);
    expect(logs).toEqual([]);
  });

  it("prints JSON with --json", async () => {
    vi.mocked(computeStatus).mockReturnValue(summary);
    await run(["status", "--json"], project());
    expect(printStatus).not.toHaveBeenCalled();
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0])).toEqual(summary);
  });
});
