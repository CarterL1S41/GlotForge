import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  I18nProvider,
  useFormat,
  useI18n,
  useI18nOptional,
  useT,
  type I18nProviderProps,
} from "../../src/runtime/context";
import { t as globalT } from "../../src/runtime/t";
import { Trans } from "../../src/runtime/trans";
import { hashMessage } from "../../src/shared/hash";
import type { Catalog, VoiceManifest } from "../../src/shared/types";
import { deferred, resetBrowser } from "../helpers/browser";

/**
 * The provider holds the active locale and its catalog. It decides which
 * language the first paint is in, loads catalogs when the locale changes,
 * and remembers the choice in a cookie (for the server) and in local
 * storage (for the next visit).
 */

afterEach(resetBrowser);

const LOCALES = ["en-US", "es-ES", "fr-FR", "ar-SA", "ja-JP"];
const SAVE = hashMessage("Save");
const CATALOGS: Record<string, Catalog> = {
  "es-ES": { [SAVE]: "Guardar" },
  "fr-FR": { [SAVE]: "Enregistrer" },
  "ar-SA": { [SAVE]: "حفظ" },
  "ja-JP": { [SAVE]: "保存" },
};

/** Shows what the provider holds, with buttons to change it. */
function Probe() {
  const i18n = useI18n();
  const t = useT();
  return (
    <div>
      <span data-testid="locale">{i18n.locale}</span>
      <span data-testid="status">{i18n.status}</span>
      <span data-testid="hook">{t("Save")}</span>
      <span data-testid="trans">
        <Trans>Save</Trans>
      </span>
      <span data-testid="voice-status">{i18n.voiceStatus}</span>
      <span data-testid="voice-variant">{String(i18n.voiceVariant)}</span>
      <span data-testid="voice-keys">
        {Object.keys(i18n.voiceManifest?.keys ?? {}).join(",")}
      </span>
      {LOCALES.map((locale) => (
        <button key={locale} onClick={() => i18n.setLocale(locale)}>
          {locale}
        </button>
      ))}
      <button onClick={() => i18n.setVoiceVariant("male")}>male voice</button>
      <button onClick={() => i18n.setVoiceVariant(null)}>default voice</button>
    </div>
  );
}

function mount(
  props: Partial<I18nProviderProps> = {},
  children: ReactNode = <Probe />,
) {
  return render(
    <I18nProvider locales={LOCALES} {...props}>
      {children}
    </I18nProvider>,
  );
}

const shown = (id: string) => screen.getByTestId(id).textContent;
const loadCatalog = () => vi.fn(async (locale: string) => CATALOGS[locale]);

describe("the first render", () => {
  it("is already translated when the server passes the locale and its catalog", () => {
    mount({ initialLocale: "es-ES", initialCatalog: CATALOGS["es-ES"] });
    // No waiting: this is what the first paint contains.
    expect(shown("locale")).toBe("es-ES");
    expect(shown("status")).toBe("ready");
    expect(shown("hook")).toBe("Guardar");
    expect(shown("trans")).toBe("Guardar");
  });

  it("does not load a catalog the server already passed", () => {
    const load = loadCatalog();
    mount({
      initialLocale: "es-ES",
      initialCatalog: CATALOGS["es-ES"],
      loadCatalog: load,
    });
    expect(load).not.toHaveBeenCalled();
  });

  it("is the source text in the source locale, with nothing to load", () => {
    const load = loadCatalog();
    mount({ initialLocale: "en-US", loadCatalog: load });
    expect(shown("status")).toBe("ready");
    expect(shown("hook")).toBe("Save");
    expect(load).not.toHaveBeenCalled();
  });

  it("shows the source text while a catalog it was not given loads", async () => {
    const pending = deferred<Catalog>();
    mount({ initialLocale: "es-ES", loadCatalog: () => pending.promise });
    expect(shown("status")).toBe("loading");
    expect(shown("hook")).toBe("Save");
    await act(async () => {
      pending.resolve(CATALOGS["es-ES"]);
    });
    expect(shown("status")).toBe("ready");
    expect(shown("hook")).toBe("Guardar");
    expect(shown("trans")).toBe("Guardar");
  });
});

describe("starting in the browser alone", () => {
  it("uses the default locale when nothing is stored", () => {
    mount();
    expect(shown("locale")).toBe("en-US");
  });

  it("uses defaultLocale when one is given", () => {
    mount({ defaultLocale: "fr-FR", loadCatalog: loadCatalog() });
    expect(shown("locale")).toBe("fr-FR");
  });

  it("uses the cookie", () => {
    document.cookie = "glotforge_locale=fr-FR; path=/";
    mount({ loadCatalog: loadCatalog() });
    expect(shown("locale")).toBe("fr-FR");
  });

  it("uses local storage when there is no cookie", () => {
    window.localStorage.setItem("glotforge:locale", "es-ES");
    mount({ loadCatalog: loadCatalog() });
    expect(shown("locale")).toBe("es-ES");
  });

  it("prefers the cookie over local storage", () => {
    document.cookie = "glotforge_locale=fr-FR; path=/";
    window.localStorage.setItem("glotforge:locale", "es-ES");
    mount({ loadCatalog: loadCatalog() });
    expect(shown("locale")).toBe("fr-FR");
  });

  it("ignores a stored locale the app does not offer", () => {
    document.cookie = "glotforge_locale=de-DE; path=/";
    window.localStorage.setItem("glotforge:locale", "it-IT");
    mount({ loadCatalog: loadCatalog() });
    expect(shown("locale")).toBe("en-US");
  });

  it("lets the server's locale win over anything stored", () => {
    document.cookie = "glotforge_locale=fr-FR; path=/";
    mount({ initialLocale: "es-ES", initialCatalog: CATALOGS["es-ES"] });
    expect(shown("locale")).toBe("es-ES");
  });
});

describe("changing the locale", () => {
  it("loads the catalog, re-renders, and remembers the choice", async () => {
    const load = loadCatalog();
    const onLocaleChange = vi.fn();
    mount({ initialLocale: "en-US", loadCatalog: load, onLocaleChange });

    fireEvent.click(screen.getByText("es-ES"));
    await waitFor(() => expect(shown("hook")).toBe("Guardar"));

    expect(shown("locale")).toBe("es-ES");
    expect(shown("status")).toBe("ready");
    expect(shown("trans")).toBe("Guardar");
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("es-ES");
    expect(onLocaleChange).toHaveBeenCalledWith("es-ES");
    expect(document.cookie).toContain("glotforge_locale=es-ES");
    expect(window.localStorage.getItem("glotforge:locale")).toBe("es-ES");
    expect(
      JSON.parse(
        window.localStorage.getItem("glotforge:catalog:es-ES") ?? "null",
      ),
    ).toEqual(CATALOGS["es-ES"]);
  });

  it("loads each locale once, however often it is chosen", async () => {
    const load = loadCatalog();
    mount({ initialLocale: "en-US", loadCatalog: load });

    fireEvent.click(screen.getByText("es-ES"));
    await waitFor(() => expect(shown("hook")).toBe("Guardar"));
    fireEvent.click(screen.getByText("fr-FR"));
    await waitFor(() => expect(shown("hook")).toBe("Enregistrer"));
    fireEvent.click(screen.getByText("es-ES"));
    expect(shown("hook")).toBe("Guardar");
    fireEvent.click(screen.getByText("en-US"));
    expect(shown("hook")).toBe("Save");

    expect(load.mock.calls.map((call) => call[0])).toEqual(["es-ES", "fr-FR"]);
  });

  it("uses the cookie name and storage prefix it is given", () => {
    mount({
      initialLocale: "en-US",
      loadCatalog: loadCatalog(),
      cookieName: "lang",
      storagePrefix: "myapp",
    });
    fireEvent.click(screen.getByText("es-ES"));
    expect(document.cookie).toContain("lang=es-ES");
    expect(document.cookie).not.toContain("glotforge_locale");
    expect(window.localStorage.getItem("myapp:locale")).toBe("es-ES");
    expect(window.localStorage.getItem("glotforge:locale")).toBeNull();
  });

  it("keeps showing the source text when a catalog fails to load", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mount({
      initialLocale: "en-US",
      loadCatalog: async () => {
        throw new Error("network down");
      },
    });
    fireEvent.click(screen.getByText("es-ES"));
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(shown("locale")).toBe("es-ES");
    expect(shown("status")).toBe("loading");
    expect(shown("hook")).toBe("Save");
  });
});

describe("the stored catalog", () => {
  it("is shown at once, then replaced by the fresh one", async () => {
    window.localStorage.setItem(
      "glotforge:catalog:es-ES",
      JSON.stringify({ [SAVE]: "Viejo" }),
    );
    const fresh = deferred<Catalog>();
    mount({ initialLocale: "es-ES", loadCatalog: () => fresh.promise });

    // The copy from the last visit, before the network answers.
    expect(shown("hook")).toBe("Viejo");
    expect(shown("status")).toBe("ready");

    await act(async () => {
      fresh.resolve(CATALOGS["es-ES"]);
    });
    expect(shown("hook")).toBe("Guardar");
    expect(
      JSON.parse(
        window.localStorage.getItem("glotforge:catalog:es-ES") ?? "null",
      ),
    ).toEqual(CATALOGS["es-ES"]);
  });

  it("is ignored when it is not valid JSON", async () => {
    window.localStorage.setItem("glotforge:catalog:es-ES", "{ broken");
    mount({ initialLocale: "es-ES", loadCatalog: loadCatalog() });
    await waitFor(() => expect(shown("hook")).toBe("Guardar"));
  });
});

describe("the <html> element", () => {
  it("gets the locale as lang and a left-to-right direction", () => {
    mount({ initialLocale: "es-ES", initialCatalog: CATALOGS["es-ES"] });
    expect(document.documentElement.lang).toBe("es-ES");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("reads right to left for a right-to-left language, and back again", async () => {
    mount({
      initialLocale: "ar-SA",
      initialCatalog: CATALOGS["ar-SA"],
      loadCatalog: loadCatalog(),
    });
    expect(document.documentElement.lang).toBe("ar-SA");
    expect(document.documentElement.dir).toBe("rtl");
    fireEvent.click(screen.getByText("en-US"));
    expect(document.documentElement.lang).toBe("en-US");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("carries the font key for locales that have one", () => {
    const fontMap = { "ja-JP": "ja" };
    mount({
      initialLocale: "ja-JP",
      initialCatalog: CATALOGS["ja-JP"],
      fontMap,
      loadCatalog: loadCatalog(),
    });
    expect(document.documentElement.getAttribute("data-i18n-font")).toBe("ja");
    fireEvent.click(screen.getByText("en-US"));
    expect(document.documentElement.hasAttribute("data-i18n-font")).toBe(false);
  });

  it("keeps the source locale as lang in the pseudo-locale", () => {
    mount({ initialLocale: "pseudo" });
    expect(document.documentElement.lang).toBe("en-US");
  });
});

describe("the hooks", () => {
  it("make the global t follow the provider", async () => {
    mount({
      initialLocale: "es-ES",
      initialCatalog: CATALOGS["es-ES"],
      loadCatalog: loadCatalog(),
    });
    expect(globalT("Save")).toBe("Guardar");
    fireEvent.click(screen.getByText("fr-FR"));
    await waitFor(() => expect(globalT("Save")).toBe("Enregistrer"));
    fireEvent.click(screen.getByText("en-US"));
    expect(globalT("Save")).toBe("Save");
  });

  it("format for the active locale", async () => {
    function Amount() {
      const { formatNumber, locale } = useFormat();
      return (
        <span data-testid="amount">{`${locale}: ${formatNumber(1234.5)}`}</span>
      );
    }
    mount(
      { initialLocale: "en-US", loadCatalog: loadCatalog() },
      <>
        <Probe />
        <Amount />
      </>,
    );
    expect(shown("amount")).toBe("en-US: 1,234.5");
    fireEvent.click(screen.getByText("es-ES"));
    await waitFor(() => expect(shown("amount")).toMatch(/^es-ES: /));
    resetBrowser();

    mount({ initialLocale: "pseudo" }, <Amount />);
    expect(shown("amount")).toBe("en-US: 1,234.5");
  });

  it("refuse to work outside a provider, except the optional one", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(
      "useI18n must be used inside <I18nProvider>",
    );

    function Optional() {
      return (
        <span data-testid="optional">
          {useI18nOptional() === null ? "none" : "some"}
        </span>
      );
    }
    render(<Optional />);
    expect(shown("optional")).toBe("none");
  });
});

describe("audio catalogs", () => {
  const manifest = (key: string): VoiceManifest => ({
    variants: ["female", "male"],
    keys: { [key]: "h1" },
    entries: {},
  });

  it("are not loaded unless the app gives a loader", () => {
    mount({ initialLocale: "en-US" });
    expect(shown("voice-status")).toBe("unavailable");
  });

  it("are loaded for the active locale, the source locale included", async () => {
    const load = vi.fn(async (locale: string) => manifest(`intro-${locale}`));
    mount({
      initialLocale: "en-US",
      loadCatalog: loadCatalog(),
      loadVoiceManifest: load,
    });

    expect(shown("voice-status")).toBe("loading");
    await waitFor(() => expect(shown("voice-status")).toBe("ready"));
    expect(shown("voice-keys")).toBe("intro-en-US");

    fireEvent.click(screen.getByText("es-ES"));
    await waitFor(() => expect(shown("voice-keys")).toBe("intro-es-ES"));
    expect(load.mock.calls.map((call) => call[0])).toEqual(["en-US", "es-ES"]);
  });

  it("use the source locale's audio in the pseudo-locale", async () => {
    const load = vi.fn(async (locale: string) => manifest(`intro-${locale}`));
    mount({ initialLocale: "pseudo", loadVoiceManifest: load });
    await waitFor(() => expect(shown("voice-keys")).toBe("intro-en-US"));
  });

  it("remember the voice the user chose", () => {
    mount({ initialLocale: "en-US" });
    expect(shown("voice-variant")).toBe("null");
    fireEvent.click(screen.getByText("male voice"));
    expect(shown("voice-variant")).toBe("male");
    expect(window.localStorage.getItem("glotforge:voice-variant")).toBe("male");
  });

  it("start with the voice chosen on an earlier visit", () => {
    window.localStorage.setItem("glotforge:voice-variant", "male");
    mount({ initialLocale: "en-US" });
    expect(shown("voice-variant")).toBe("male");
    fireEvent.click(screen.getByText("default voice"));
    expect(shown("voice-variant")).toBe("null");
  });
});
