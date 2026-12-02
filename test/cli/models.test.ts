import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MODELS,
  costUsd,
  resolveModel,
  resolvePricing,
  thinkingParam,
} from "../../src/cli/models";
import { parseModelRef, resolveProvider } from "../../src/cli/providers";
import type { ResolvedConfig } from "../../src/shared/types";

/**
 * Which model a locale runs on, what it costs and how thinking is asked
 * for. The prices here are the ones written in src/cli/models.ts; these
 * tests pin the arithmetic and the lookup order, not the providers' own
 * price lists.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

function quietWarnings() {
  return vi.spyOn(console, "warn").mockImplementation(() => undefined);
}

describe("parseModelRef", () => {
  it("reads a bare id as an Anthropic model", () => {
    expect(parseModelRef("claude-opus-5")).toEqual({
      provider: "anthropic",
      model: "claude-opus-5",
      raw: "claude-opus-5",
    });
  });

  it("splits provider:model at the first colon", () => {
    expect(parseModelRef("openai:gpt-5.2")).toEqual({
      provider: "openai",
      model: "gpt-5.2",
      raw: "openai:gpt-5.2",
    });
    expect(parseModelRef("openrouter:deepseek/deepseek-v4").model).toBe(
      "deepseek/deepseek-v4",
    );
    expect(parseModelRef("ollama:qwen3:8b")).toEqual({
      provider: "ollama",
      model: "qwen3:8b",
      raw: "ollama:qwen3:8b",
    });
  });
});

describe("resolvePricing", () => {
  it("uses the built-in price of an Anthropic model", () => {
    expect(
      resolvePricing("claude-opus-5", "anthropic", "claude-opus-5", {}),
    ).toEqual({
      label: "Claude Opus 5",
      pricing: { inputPerMTok: 5, outputPerMTok: 25 },
    });
  });

  it("has a built-in price for every model in the registry", () => {
    for (const [id, spec] of Object.entries(MODELS)) {
      expect(spec.id).toBe(id);
      expect(resolvePricing(id, "anthropic", id, {})).toEqual({
        label: spec.label,
        pricing: spec.pricing,
      });
      expect(spec.pricing.inputPerMTok).toBeGreaterThan(0);
      expect(spec.pricing.outputPerMTok).toBeGreaterThan(
        spec.pricing.inputPerMTok,
      );
    }
  });

  it("carries the price written for each of the current models", () => {
    const priceOf = (id: string) => [
      MODELS[id].pricing.inputPerMTok,
      MODELS[id].pricing.outputPerMTok,
    ];
    expect(priceOf("claude-opus-5-5")).toEqual([4, 20]);
    expect(priceOf("claude-sonnet-5-5")).toEqual([2, 10]);
    expect(priceOf("claude-haiku-5-5")).toEqual([0.1, 0.5]);
    expect(priceOf("claude-fable-5-2")).toEqual([8, 40]);
    expect(priceOf("claude-fable-5-1")).toEqual([10, 50]);
  });

  it("prefers a price from the config, by full reference or by model id", () => {
    const configured = {
      "openai:gpt-5.2": { inputPerMTok: 1.25, outputPerMTok: 10 },
      "deepseek/deepseek-v4": {
        inputPerMTok: 0.3,
        outputPerMTok: 1.2,
        label: "DeepSeek",
      },
      "claude-opus-5": { inputPerMTok: 1, outputPerMTok: 2 },
    };
    expect(
      resolvePricing("openai:gpt-5.2", "openai", "gpt-5.2", configured),
    ).toEqual({
      label: "openai:gpt-5.2",
      pricing: { inputPerMTok: 1.25, outputPerMTok: 10 },
    });
    expect(
      resolvePricing(
        "openrouter:deepseek/deepseek-v4",
        "openrouter",
        "deepseek/deepseek-v4",
        configured,
      ),
    ).toEqual({
      label: "DeepSeek",
      pricing: { inputPerMTok: 0.3, outputPerMTok: 1.2 },
    });
    // A config entry outranks the built-in price.
    expect(
      resolvePricing("claude-opus-5", "anthropic", "claude-opus-5", configured)
        .pricing,
    ).toEqual({ inputPerMTok: 1, outputPerMTok: 2 });
  });

  it("assumes Opus pricing for an Anthropic model it does not know, with a warning", () => {
    const warn = quietWarnings();
    expect(
      resolvePricing("claude-test-a", "anthropic", "claude-test-a", {}),
    ).toEqual({
      label: "claude-test-a",
      pricing: { inputPerMTok: 5, outputPerMTok: 25 },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(
      '"claude-test-a" is not in the registry',
    );
  });

  it("reports $0 for another provider's model with no price, with a warning", () => {
    const warn = quietWarnings();
    expect(resolvePricing("ollama:test-b", "ollama", "test-b", {})).toEqual({
      label: "ollama:test-b",
      pricing: { inputPerMTok: 0, outputPerMTok: 0 },
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(
      'no pricing for "ollama:test-b"',
    );
  });

  it("warns about the same model only once", () => {
    const warn = quietWarnings();
    resolveModel("claude-test-c");
    resolveModel("claude-test-c");
    resolvePricing("ollama:test-d", "ollama", "test-d", {});
    resolvePricing("ollama:test-d", "ollama", "test-d", {});
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("thinkingParam", () => {
  it("turns adaptive thinking on or off for a model that thinks by default", () => {
    expect(thinkingParam(MODELS["claude-opus-5"], true)).toEqual({
      type: "adaptive",
    });
    expect(thinkingParam(MODELS["claude-opus-5"], false)).toEqual({
      type: "disabled",
    });
    expect(thinkingParam(MODELS["claude-sonnet-5"], false)).toEqual({
      type: "disabled",
    });
  });

  it("asks for adaptive thinking only when wanted on a model that does not by default", () => {
    expect(thinkingParam(MODELS["claude-opus-4-8"], true)).toEqual({
      type: "adaptive",
    });
    expect(thinkingParam(MODELS["claude-opus-4-8"], false)).toBeUndefined();
  });

  it("gives a thinking budget to a model that takes one", () => {
    expect(thinkingParam(MODELS["claude-haiku-4-5"], true)).toEqual({
      type: "enabled",
      budget_tokens: 8192,
    });
    expect(thinkingParam(MODELS["claude-haiku-4-5"], false)).toBeUndefined();
  });

  it("sends nothing to a model that always thinks, and says so when asked to stop", () => {
    const warn = quietWarnings();
    expect(thinkingParam(MODELS["claude-fable-5"], true)).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    expect(thinkingParam(MODELS["claude-fable-5"], false)).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(
      "cannot run with thinking off",
    );
  });

  it("treats the newer Fable models the same way", () => {
    const warn = quietWarnings();
    for (const id of ["claude-fable-5-2", "claude-fable-5-1"]) {
      expect(thinkingParam(MODELS[id], true)).toBeUndefined();
      expect(thinkingParam(MODELS[id], false)).toBeUndefined();
    }
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("turns thinking off on Haiku 5.5 the plain way", () => {
    expect(thinkingParam(MODELS["claude-haiku-5-5"], true)).toEqual({
      type: "adaptive",
    });
    expect(thinkingParam(MODELS["claude-haiku-5-5"], false)).toEqual({
      type: "disabled",
    });
  });

  it("turns thinking off on Sonnet 5.5 with the setting that model takes", () => {
    expect(thinkingParam(MODELS["claude-sonnet-5-5"], true)).toEqual({
      type: "adaptive",
    });
    expect(thinkingParam(MODELS["claude-sonnet-5-5"], false)).toEqual({
      type: "between_tools",
    });
  });

  it("never sends a thinking setting to Opus 5.5, which always thinks", () => {
    const warn = quietWarnings();
    expect(thinkingParam(MODELS["claude-opus-5-5"], true)).toBeUndefined();
    expect(thinkingParam(MODELS["claude-opus-5-5"], false)).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it("marks only Haiku 5.5 as having no server-side fallback", () => {
    const without = Object.values(MODELS)
      .filter((spec) => spec.noServerFallback)
      .map((spec) => spec.id);
    expect(without).toEqual(["claude-haiku-5-5"]);
  });
});

describe("costUsd", () => {
  const opus = { inputPerMTok: 5, outputPerMTok: 25 };

  it("prices input and output tokens per million", () => {
    expect(costUsd(opus, 1_000_000, 1_000_000)).toBe(30);
    expect(costUsd(opus, 2000, 1000)).toBeCloseTo(0.035, 10);
    expect(costUsd(opus, 1_000_000, 0)).toBe(5);
    expect(costUsd(opus, 0, 1_000_000)).toBe(25);
  });

  it("is zero for no tokens or a free model", () => {
    expect(costUsd(opus, 0, 0)).toBe(0);
    expect(costUsd({ inputPerMTok: 0, outputPerMTok: 0 }, 5000, 5000)).toBe(0);
  });
});

describe("resolveProvider", () => {
  function config(providers: Record<string, unknown>): ResolvedConfig {
    return { translation: { providers } } as unknown as ResolvedConfig;
  }

  it("refuses a provider that is neither built in nor configured", () => {
    expect(() => resolveProvider("test-unknown", config({}))).toThrow(
      'unknown translation provider "test-unknown"',
    );
  });

  it("needs a base URL for a configured provider", () => {
    expect(() =>
      resolveProvider("test-nourl", config({ "test-nourl": {} })),
    ).toThrow(
      'translation provider "test-nourl" needs a baseUrl in translation.providers',
    );
  });

  it("builds a configured OpenAI-compatible provider once and reuses it", () => {
    const settings = config({
      "test-ollama": { baseUrl: "http://localhost:11434/v1", apiKeyEnv: "" },
    });
    const first = resolveProvider("test-ollama", settings);
    expect(first.id).toBe("test-ollama");
    expect(first.countInputTokens).toBeUndefined();
    expect(resolveProvider("test-ollama", settings)).toBe(first);
  });

  it("has OpenAI built in", () => {
    expect(resolveProvider("openai", config({})).id).toBe("openai");
  });
});
