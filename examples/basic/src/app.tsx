import { Plural, Trans, msg, t, useT } from "glotforge";

// Defined once, before any locale exists: msg marks it, the render site
// translates it.
const PAGES = [{ id: "settings", title: msg("Settings", { context: "page title" }) }];

export function Example({ name, count }: { name: string; count: number }) {
  const translate = useT();

  return (
    <main>
      {/* voice: the CLI also generates spoken audio for this one. */}
      <h1>
        <Trans voice="hello">Hello, I am GlotForge.</Trans>
      </h1>

      {/* Links and bold text stay ordinary JSX. */}
      <p>
        <Trans>
          Contact <a href="/support">our team</a> before <b>Friday</b>
        </Trans>
      </p>

      {/* context tells two meanings of one word apart. */}
      <button>
        <Trans context="wire as in wire transfer">Wire</Trans>
      </button>

      <p>
        <Plural value={count} one="# item" other="# items" _0="No items" />
      </p>

      {/* t is for text JSX cannot wrap. */}
      <input placeholder={t`Search transactions`} />
      <p>{t`Welcome back, ${name}`}</p>

      <h2>{translate(PAGES[0].title)}</h2>

      {/* The glossary says what "book" means in this app. */}
      <button>
        <Trans>Book the payment</Trans>
      </button>
    </main>
  );
}
