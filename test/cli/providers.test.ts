import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { resolveProvider, type ProviderRequest } from "../../src/cli/providers";
import type { ResolvedConfig } from "../../src/shared/types";
import {
  installNetwork,
  json,
  requests,
  resetNetwork,
  respond,
  restoreNetwork,
  text,
} from "../helpers/network";

/**
 * What each kind of provider actually sends, and how it reads the answer.
 * The network is a stand-in, so these pin GlotForge's side of the
 * conversation: they do not show that a real provider accepts it.
 */

beforeAll(installNetwork);
afterAll(restoreNetwork);

afterEach(() => {
  resetNetwork();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function config(providers: Record<string, unknown> = {}): ResolvedConfig {
  return { translation: { providers } } as unknown as ResolvedConfig;
}

const request = (
  overrides: Partial<ProviderRequest> = {},
): ProviderRequest => ({
  model: "some-model",
  system: "You translate.",
  user: '[{"id":"h1","message":"Save"}]',
  maxTokens: 1000,
  thinking: false,
  ...overrides,
});

const completion = (
  content: string | null,
  finish = "stop",
  usage?: Record<string, number>,
) =>
  json({
    choices: [{ message: { content }, finish_reason: finish }],
    ...(usage ? { usage } : {}),
  });

const sentBody = (index = 0) => requests[index].body as Record<string, unknown>;

function quietWarnings() {
  return vi.spyOn(console, "warn").mockImplementation(() => undefined);
}

/* --------------------------- OpenAI-compatible --------------------------- */

describe("an OpenAI-compatible provider", () => {
  // Each test names its own provider: one is built per name and then reused.
  function provider(name: string, settings: Record<string, unknown> = {}) {
    return resolveProvider(
      name,
      config({
        [name]: {
          baseUrl: `http://${name}.test/v1`,
          apiKeyEnv: "",
          ...settings,
        },
      }),
    );
  }

  it("posts the system and user messages to the chat completions address", async () => {
    respond("basic.test", () => completion('{"h1":"Guardar"}'));
    await provider("basic").translateBatch(request());

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("http://basic.test/v1/chat/completions");
    expect(requests[0].method).toBe("POST");
    expect(requests[0].headers["content-type"]).toBe("application/json");
    expect(sentBody()).toEqual({
      model: "some-model",
      messages: [
        { role: "system", content: "You translate." },
        { role: "user", content: '[{"id":"h1","message":"Save"}]' },
      ],
      max_tokens: 1000,
    });
  });

  it("does not double the slash of a base address that ends in one", async () => {
    respond("slash.test", () => completion("{}"));
    await provider("slash", {
      baseUrl: "http://slash.test/v1/",
    }).translateBatch(request());
    expect(requests[0].url).toBe("http://slash.test/v1/chat/completions");
  });

  it("returns the text and the token counts", async () => {
    respond("usage.test", () =>
      completion('{"h1":"Guardar"}', "stop", {
        prompt_tokens: 120,
        completion_tokens: 30,
      }),
    );
    expect(await provider("usage").translateBatch(request())).toEqual({
      kind: "ok",
      text: '{"h1":"Guardar"}',
      inputTokens: 120,
      outputTokens: 30,
    });
  });

  it("counts no tokens when the server reports none, and reads empty content as empty text", async () => {
    respond("bare.test", () => completion(null));
    expect(await provider("bare").translateBatch(request())).toEqual({
      kind: "ok",
      text: "",
      inputTokens: 0,
      outputTokens: 0,
    });
  });

  it("recognises a refusal and a cut-off answer", async () => {
    respond("filter.test", () => completion("", "content_filter"));
    expect((await provider("filter").translateBatch(request())).kind).toBe(
      "refusal",
    );
    respond("length.test", () => completion("{", "length"));
    expect((await provider("length").translateBatch(request())).kind).toBe(
      "truncated",
    );
  });

  it("fails on an answer with no choices", async () => {
    respond("empty.test", () => json({ choices: [] }));
    await expect(provider("empty").translateBatch(request())).rejects.toThrow(
      "empty: response had no choices",
    );
  });

  it("reports the status and the start of the body when the server errors", async () => {
    respond("down.test", () =>
      text("upstream unavailable", 503, "Service Unavailable"),
    );
    await expect(provider("down").translateBatch(request())).rejects.toThrow(
      "down 503 Service Unavailable: upstream unavailable",
    );
    expect(requests).toHaveLength(1);
  });

  describe("the key", () => {
    it("is sent as a bearer token from the variable the config names", async () => {
      vi.stubEnv("GLOTFORGE_TEST_PROVIDER_KEY", "secret-123");
      respond("keyed.test", () => completion("{}"));
      await provider("keyed", {
        apiKeyEnv: "GLOTFORGE_TEST_PROVIDER_KEY",
      }).translateBatch(request());
      expect(requests[0].headers.authorization).toBe("Bearer secret-123");
    });

    it("is left out, with one warning, when that variable is not set", async () => {
      const warn = quietWarnings();
      respond("unset.test", () => completion("{}"));
      const unset = provider("unset", {
        apiKeyEnv: "GLOTFORGE_TEST_PROVIDER_UNSET",
      });
      await unset.translateBatch(request());
      await unset.translateBatch(request());

      expect(requests[0].headers.authorization).toBeUndefined();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain(
        "GLOTFORGE_TEST_PROVIDER_UNSET is not set — sending unauthenticated requests",
      );
    });

    it("is left out silently when the config names no variable", async () => {
      const warn = quietWarnings();
      respond("open.test", () => completion("{}"));
      await provider("open").translateBatch(request());
      expect(requests[0].headers.authorization).toBeUndefined();
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe("thinking and effort", () => {
    it("sends no effort when thinking is off", async () => {
      respond("quiet.test", () => completion("{}"));
      await provider("quiet").translateBatch(request({ thinking: false }));
      expect(sentBody().reasoning_effort).toBeUndefined();
    });

    it("sends a medium effort when thinking is on and none was chosen", async () => {
      respond("think.test", () => completion("{}"));
      await provider("think").translateBatch(request({ thinking: true }));
      expect(sentBody().reasoning_effort).toBe("medium");
    });

    it("sends the chosen effort", async () => {
      respond("effort.test", () => completion("{}"));
      await provider("effort").translateBatch(
        request({ thinking: true, effort: "low" }),
      );
      expect(sentBody().reasoning_effort).toBe("low");
    });

    it.each([["xhigh"], ["max"]])(
      "lowers %s to high, with a warning",
      async (effort) => {
        const warn = quietWarnings();
        respond("clamp.test", () => completion("{}"));
        await provider("clamp").translateBatch(
          request({ thinking: true, effort }),
        );
        expect(sentBody().reasoning_effort).toBe("high");
        expect(String(warn.mock.calls[0][0])).toContain(
          `effort "${effort}" is not supported by clamp`,
        );
      },
    );
  });

  describe("servers that reject a parameter", () => {
    it("drops the effort and tries once more", async () => {
      respond("noeffort.test", (received) =>
        "reasoning_effort" in (received.body as object)
          ? text(
              "Unrecognized request argument supplied: reasoning_effort",
              400,
              "Bad Request",
            )
          : completion('{"h1":"Guardar"}'),
      );
      const result = await provider("noeffort").translateBatch(
        request({ thinking: true }),
      );
      expect(result.kind).toBe("ok");
      expect(requests).toHaveLength(2);
      expect(sentBody(0).reasoning_effort).toBe("medium");
      expect(sentBody(1).reasoning_effort).toBeUndefined();
      expect(sentBody(1).max_tokens).toBe(1000);
    });

    it("switches max_tokens for max_completion_tokens and tries once more", async () => {
      respond("newname.test", (received) =>
        "max_tokens" in (received.body as object)
          ? text(
              "Unrecognized request argument supplied: max_tokens",
              400,
              "Bad Request",
            )
          : completion('{"h1":"Guardar"}'),
      );
      const result = await provider("newname").translateBatch(request());
      expect(result.kind).toBe("ok");
      expect(requests).toHaveLength(2);
      expect(sentBody(1).max_tokens).toBeUndefined();
      expect(sentBody(1).max_completion_tokens).toBe(1000);
    });

    it("keeps the limit when the error names both parameters", async () => {
      // OpenAI's own wording for a model that wants the newer name.
      respond("bothnames.test", (received) =>
        "max_tokens" in (received.body as object)
          ? text(
              "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
              400,
              "Bad Request",
            )
          : completion('{"h1":"Guardar"}'),
      );
      const result = await provider("bothnames").translateBatch(request());
      expect(result.kind).toBe("ok");
      expect(requests).toHaveLength(2);
      expect(sentBody(1).max_tokens).toBeUndefined();
      expect(sentBody(1).max_completion_tokens).toBe(1000);
    });

    it("swaps the other way when it sent the newer name", async () => {
      vi.stubEnv("OPENAI_TRANSLATION_KEY", "openai-key");
      let asked = 0;
      respond("api.openai.com", () =>
        ++asked === 1
          ? text(
              "Unsupported parameter: 'max_completion_tokens'. Use 'max_tokens' instead.",
              400,
              "Bad Request",
            )
          : completion('{"h1":"Guardar"}'),
      );
      const result = await resolveProvider("openai", config()).translateBatch(
        request(),
      );
      expect(result.kind).toBe("ok");
      expect(requests).toHaveLength(2);
      expect(sentBody(0).max_completion_tokens).toBe(1000);
      expect(sentBody(1).max_completion_tokens).toBeUndefined();
      expect(sentBody(1).max_tokens).toBe(1000);
    });

    it("gives up when the second try fails too", async () => {
      respond("stubborn.test", () =>
        text(
          "Unrecognized request argument supplied: reasoning_effort",
          400,
          "Bad Request",
        ),
      );
      await expect(
        provider("stubborn").translateBatch(request({ thinking: true })),
      ).rejects.toThrow("stubborn 400 Bad Request");
      expect(requests).toHaveLength(2);
    });
  });

  it("offers no token counting, so the estimate falls back to a ratio", () => {
    expect(provider("nocount").countInputTokens).toBeUndefined();
  });
});

describe("the built-in OpenAI provider", () => {
  it("calls OpenAI's own address with its newer token parameter and its own key", async () => {
    vi.stubEnv("OPENAI_TRANSLATION_KEY", "openai-key");
    respond("api.openai.com", () => completion("{}"));
    await resolveProvider("openai", config()).translateBatch(request());

    expect(requests[0].url).toBe("https://api.openai.com/v1/chat/completions");
    expect(requests[0].headers.authorization).toBe("Bearer openai-key");
    expect(sentBody().max_completion_tokens).toBe(1000);
    expect(sentBody().max_tokens).toBeUndefined();
  });
});

/* -------------------------------- Anthropic -------------------------------- */

describe("the Anthropic provider", () => {
  const message = (overrides: Record<string, unknown> = {}) =>
    json({
      id: "msg_test",
      type: "message",
      role: "assistant",
      model: "claude-opus-5",
      content: [{ type: "text", text: '{"h1":"Guardar"}' }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 7 },
      ...overrides,
    });

  function anthropic() {
    vi.stubEnv("ANTHROPIC_TRANSLATION_KEY", "anthropic-test-key");
    return resolveProvider("anthropic", config());
  }

  const created = () =>
    requests.filter((sent) => !sent.url.includes("count_tokens"));

  it("counts input tokens through the counting address", async () => {
    respond("count_tokens", () => json({ input_tokens: 42 }));
    const provider = anthropic();
    expect(
      await provider.countInputTokens?.(
        "claude-opus-5",
        "You translate.",
        "payload",
      ),
    ).toBe(42);

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toContain("/v1/messages/count_tokens");
    expect(requests[0].headers.authorization).toBe("Bearer anthropic-test-key");
    expect(requests[0].body).toMatchObject({
      model: "claude-opus-5",
      system: "You translate.",
      messages: [{ role: "user", content: "payload" }],
    });
  });

  it("marks the system prompt for caching and asks for the refusal fallback", async () => {
    respond("/v1/messages", () => message());
    await anthropic().translateBatch(
      request({ model: "claude-opus-5", thinking: true }),
    );

    const [sent] = created();
    expect(sent.url).toContain("/v1/messages");
    expect(sent.headers.authorization).toBe("Bearer anthropic-test-key");
    expect(sent.headers["anthropic-beta"]).toContain(
      "server-side-fallback-2026-07-01",
    );
    expect(sent.body).toMatchObject({
      model: "claude-opus-5",
      max_tokens: 1000,
      system: [
        {
          type: "text",
          text: "You translate.",
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [{ role: "user", content: '[{"id":"h1","message":"Save"}]' }],
      fallbacks: "default",
      thinking: { type: "adaptive" },
    });
    expect(
      (sent.body as Record<string, unknown>).output_config,
    ).toBeUndefined();
  });

  it("sets thinking the way each model needs it", async () => {
    respond("/v1/messages", () => message());
    const provider = anthropic();
    const thinkingSent = async (model: string, thinking: boolean) => {
      resetNetwork();
      respond("/v1/messages", () => message());
      await provider.translateBatch(request({ model, thinking }));
      return (created()[0].body as Record<string, unknown>).thinking;
    };

    expect(await thinkingSent("claude-opus-5", false)).toEqual({
      type: "disabled",
    });
    expect(await thinkingSent("claude-opus-4-8", true)).toEqual({
      type: "adaptive",
    });
    expect(await thinkingSent("claude-opus-4-8", false)).toBeUndefined();
    expect(await thinkingSent("claude-haiku-4-5", true)).toEqual({
      type: "enabled",
      budget_tokens: 8192,
    });
    expect(await thinkingSent("claude-fable-5", true)).toBeUndefined();
    expect(await thinkingSent("claude-sonnet-5-5", false)).toEqual({
      type: "between_tools",
    });
    expect(await thinkingSent("claude-haiku-5-5", false)).toEqual({
      type: "disabled",
    });
    expect(await thinkingSent("claude-opus-5-5", true)).toBeUndefined();
  });

  it("asks for no fallback on a model that has none", async () => {
    respond("/v1/messages", () => message());
    const provider = anthropic();
    await provider.translateBatch(
      request({ model: "claude-haiku-5-5", thinking: true }),
    );
    await provider.translateBatch(
      request({ model: "claude-sonnet-5-5", thinking: true }),
    );

    const [haiku, sonnet] = created();
    expect((haiku.body as Record<string, unknown>).fallbacks).toBeUndefined();
    expect(haiku.headers["anthropic-beta"] ?? "").not.toContain(
      "server-side-fallback",
    );
    expect((sonnet.body as Record<string, unknown>).fallbacks).toBe("default");
    expect(sonnet.headers["anthropic-beta"]).toContain(
      "server-side-fallback-2026-07-01",
    );
  });

  it("sends the effort when one is chosen", async () => {
    respond("/v1/messages", () => message());
    await anthropic().translateBatch(
      request({ model: "claude-opus-5", thinking: true, effort: "high" }),
    );
    expect(
      (created()[0].body as Record<string, unknown>).output_config,
    ).toEqual({ effort: "high" });
  });

  it("returns the text blocks joined, and counts cached tokens as input", async () => {
    respond("/v1/messages", () =>
      message({
        content: [
          {
            type: "thinking",
            thinking: "Considering register.",
            signature: "sig",
          },
          { type: "text", text: '{"h1":' },
          { type: "text", text: '"Guardar"}' },
        ],
        usage: {
          input_tokens: 10,
          cache_creation_input_tokens: 5,
          cache_read_input_tokens: 3,
          output_tokens: 7,
        },
      }),
    );
    expect(
      await anthropic().translateBatch(request({ model: "claude-opus-5" })),
    ).toEqual({
      kind: "ok",
      text: '{"h1":"Guardar"}',
      inputTokens: 18,
      outputTokens: 7,
    });
  });

  it("recognises a refusal and a cut-off answer", async () => {
    const provider = anthropic();
    respond("/v1/messages", () =>
      message({ stop_reason: "refusal", content: [] }),
    );
    expect(
      (await provider.translateBatch(request({ model: "claude-opus-5" }))).kind,
    ).toBe("refusal");

    resetNetwork();
    respond("/v1/messages", () => message({ stop_reason: "max_tokens" }));
    expect(
      (await provider.translateBatch(request({ model: "claude-opus-5" }))).kind,
    ).toBe("truncated");
  });
});
