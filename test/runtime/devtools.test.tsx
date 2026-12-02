import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { I18nProvider } from "../../src/runtime/context";
import { I18nDevtools } from "../../src/runtime/devtools";
import { pseudoize } from "../../src/runtime/pseudo";
import { Trans } from "../../src/runtime/trans";
import { hashMessage } from "../../src/shared/hash";
import { resetBrowser } from "../helpers/browser";

/**
 * The devtools are for the people checking translations: a toggle only
 * permitted users see, a quick locale switcher, and an inspector that
 * shows what a piece of text is and whether it is translated.
 */

afterEach(resetBrowser);

const SAVE = hashMessage("Save");
const POST = hashMessage("Post", "verb");

function mount(allowed: boolean) {
  return render(
    <I18nProvider
      locales={["en-US", "es-ES"]}
      initialLocale="es-ES"
      initialCatalog={{ [SAVE]: "Guardar" }}
      devtoolsAllowed={allowed}
    >
      <p data-testid="save">
        <Trans>Save</Trans>
      </p>
      <p data-testid="post">
        <Trans context="verb">Post</Trans>
      </p>
      <p data-testid="plain">Not a translated chunk</p>
      <I18nDevtools />
    </I18nProvider>,
  );
}

const toggle = () => screen.getByTitle("Translation devtools");
const chunkIn = (testId: string) =>
  screen.getByTestId(testId).querySelector("[data-i18n-id]") as Element;

describe("I18nDevtools", () => {
  it("shows nothing to a user who is not allowed", () => {
    mount(false);
    expect(screen.queryByTitle("Translation devtools")).toBeNull();
    expect(screen.queryByText(/i18n devtools/)).toBeNull();
  });

  it("shows nothing outside a provider", () => {
    const { container } = render(<I18nDevtools />);
    expect(container.innerHTML).toBe("");
  });

  it("shows an allowed user the toggle, with the panel closed", () => {
    mount(true);
    expect(toggle()).not.toBeNull();
    expect(screen.queryByText(/i18n devtools/)).toBeNull();
    expect(
      screen.getByTestId("save").querySelector("[data-i18n-id]"),
    ).toBeNull();
  });

  it("opens the panel, marks every chunk, and remembers it is on", () => {
    mount(true);
    fireEvent.click(toggle());
    expect(screen.getByText(/i18n devtools/)).not.toBeNull();
    expect(chunkIn("save").getAttribute("data-i18n-id")).toBe(SAVE);
    expect(chunkIn("post").getAttribute("data-i18n-id")).toBe(POST);
    expect(window.localStorage.getItem("glotforge:devtools")).toBe("on");
  });

  it("closes again and removes the marks", () => {
    mount(true);
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    expect(screen.queryByText(/i18n devtools/)).toBeNull();
    expect(
      screen.getByTestId("save").querySelector("[data-i18n-id]"),
    ).toBeNull();
    expect(window.localStorage.getItem("glotforge:devtools")).toBe("off");
  });

  it("opens straight away for a user who left it on", () => {
    window.localStorage.setItem("glotforge:devtools", "on");
    mount(true);
    expect(screen.getByText(/i18n devtools/)).not.toBeNull();
  });

  it("offers every locale and the pseudo-locale", () => {
    mount(true);
    fireEvent.click(toggle());
    for (const name of ["en-US", "es-ES", "pseudo"]) {
      expect(screen.getByRole("button", { name })).not.toBeNull();
    }
  });

  it("switches locale from the panel", () => {
    mount(true);
    fireEvent.click(toggle());
    expect(screen.getByTestId("save").textContent).toBe("Guardar");
    fireEvent.click(screen.getByRole("button", { name: "en-US" }));
    expect(screen.getByTestId("save").textContent).toBe("Save");
    fireEvent.click(screen.getByRole("button", { name: "pseudo" }));
    expect(screen.getByTestId("save").textContent).toBe(pseudoize("Save"));
  });

  describe("the inspector", () => {
    it("shows the hash, source text and translation of the chunk under the pointer", () => {
      mount(true);
      fireEvent.click(toggle());
      fireEvent.mouseOver(chunkIn("save"));
      expect(screen.getByText(`#${SAVE}`)).not.toBeNull();
      expect(screen.getByText("Save")).not.toBeNull();
      // Once on the page, once in the inspector.
      expect(screen.getAllByText("Guardar")).toHaveLength(2);
    });

    it("shows the context and says when the translation is missing", () => {
      mount(true);
      fireEvent.click(toggle());
      fireEvent.mouseOver(chunkIn("post"));
      expect(screen.getByText(`#${POST}`)).not.toBeNull();
      expect(screen.getByText("context: verb")).not.toBeNull();
      expect(screen.getByText("missing in es-ES")).not.toBeNull();
    });

    it("goes away when the pointer leaves translated text", () => {
      mount(true);
      fireEvent.click(toggle());
      fireEvent.mouseOver(chunkIn("save"));
      fireEvent.mouseOver(screen.getByTestId("plain"));
      expect(screen.queryByText(`#${SAVE}`)).toBeNull();
    });

    it("does nothing while the panel is closed", () => {
      mount(true);
      fireEvent.mouseOver(screen.getByTestId("save"));
      expect(screen.queryByText(`#${SAVE}`)).toBeNull();
    });

    it("shows no translation line in the source locale", () => {
      mount(true);
      fireEvent.click(toggle());
      fireEvent.click(screen.getByRole("button", { name: "en-US" }));
      fireEvent.mouseOver(chunkIn("post"));
      expect(screen.getByText(`#${POST}`)).not.toBeNull();
      expect(screen.queryByText(/missing in/)).toBeNull();
    });
  });
});
