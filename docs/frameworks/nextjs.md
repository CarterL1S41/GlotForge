# Setup in a Next.js app

## 0. Install

```
npm install glotforge
```

It is one package: the runtime your app imports, and the CLI, loader and
lint plugin you use while building. The CLI brings its own dependencies (the
Anthropic SDK, TypeScript and an MP3 encoder, about 50 MB between them).
None of that reaches the browser. A bundler includes only what your app
imports, and the runtime imports none of it.

## 1. Config

```
npx glotforge init
```

creates `i18n.config.json`. Filled in for an app, it looks like this:

```json
{
  "locales": ["es-ES", "fr-FR", "pt-BR", "id-ID", "ja-JP", "ko-KR"],
  "sourceLocale": "en-US",
  "include": ["src/**/*.{ts,tsx,js,jsx}"],
  "exclude": [],
  "catalogDir": "i18n",
  "translation": {
    "model": "claude-opus-5-5",
    "batchSize": 20,
    "appContext": "Acme Dashboard — internal finance tooling. Formal but plain register.",
    "glossary": {
      "book": "to record a transaction, never a publication",
      "Acme": "keep untranslated (product name)"
    }
  }
}
```

Write a real `appContext` — it rides along in every translation prompt and is
the single biggest lever on translation quality.

`glossary` holds the rulings that must come out the same in every string.
Each entry is a label and the guidance for it, and the whole list goes with
every prompt. Use it to pin a term, to keep a name untranslated, or for a
standing rule that is not a term at all (`"formality": "always the formal
form of address"`). Keep it short: every entry is paid for in every request.

## 2. The loader (required)

`next.config.ts`:

```ts
const GLOTFORGE = "glotforge/loader";

const nextConfig = {
  // Turbopack: the default bundler from Next.js 16.
  turbopack: {
    rules: {
      "./src/**/*.tsx": { loaders: [GLOTFORGE] },
      "./src/**/*.ts": { loaders: [GLOTFORGE] },
    },
  },
  // webpack: `--webpack` runs, and Next.js before 16.
  webpack(config) {
    config.module.rules.push({
      test: /\.(ts|tsx|js|jsx)$/,
      exclude: /node_modules/,
      enforce: "pre",
      use: [GLOTFORGE],
    });
    return config;
  },
};
```

Register it for both, so the app builds the same whichever bundler runs.
Leave `as` off the Turbopack rules: the loader returns the same kind of file
it was given, and `as` would rename the output.

The loader rewrites, at build time:

```tsx
<Trans>Hello <b>{user.name}</b></Trans>
// becomes
<Trans id="1abc..." message={"Hello <bold>{name}</bold>"} values={{ "name": (user.name) }}>...</Trans>
```

so a render is: one object lookup, one cached parse, done. Without the loader,
static text still works (the runtime falls back to hashing), but interpolated
`t\`...\``/`<Trans>{expr}</Trans>` degrade to the source language with a
dev-console warning — treat the loader as required.

## 3. The provider — and the no-flash recipe

The locale lives in a cookie (so the **server** renders the right language on
first paint) and localStorage caches the catalog. Client-side navigation never
re-reads either, so page changes never flash; the cookie+`initialCatalog` pair
is what makes the _first_ paint already translated.

Root layout (server component):

```tsx
import { cookies } from "next/headers";
import { readLocaleCookie, pickLocale } from "glotforge/server";

const LOCALES = ["en-US", "es-ES", "fr-FR", "pt-BR", "id-ID", "ja-JP", "ko-KR"];

export default async function RootLayout({ children }) {
  const cookieStore = await cookies();
  const locale = pickLocale(
    cookieStore.get("glotforge_locale")?.value,
    LOCALES,
    "en-US",
  );
  const catalog =
    locale === "en-US"
      ? null
      : (await import(`@/i18n/catalog/${locale}.json`)).default;

  return (
    <html lang={locale}>
      <body>
        <Providers locale={locale} catalog={catalog}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
```

Client providers file:

```tsx
"use client";
import { I18nProvider, I18nDevtools } from "glotforge";

export function Providers({ locale, catalog, user, children }) {
  return (
    <I18nProvider
      locales={LOCALES}
      sourceLocale="en-US"
      initialLocale={locale}
      initialCatalog={catalog}
      loadCatalog={(l) =>
        import(`@/i18n/catalog/${l}.json`).then((m) => m.default)
      }
      fontMap={{ "ja-JP": "ja", "ko-KR": "ko" }}
      devtoolsAllowed={user?.i18nDevtoolsPermitted === true}
    >
      {children}
      <I18nDevtools />
    </I18nProvider>
  );
}
```

Only the active locale's catalog is ever loaded (lazy per-locale chunks —
no 9,000-line all-languages bundle). `fontMap` writes
`<html data-i18n-font="ja">` for locale-specific font stacks in CSS; the
provider also maintains `lang` and `dir` (RTL-ready).

## 4. ESLint enforcement

`eslint.config.mjs`:

```js
import glotforge from "glotforge/eslint";
export default [glotforge.configs.recommended];
```

- `no-bare-text` — bare JSX text and watched attributes (`placeholder`,
  `aria-label`, `title`, `alt`, ...) must go through `<Trans>` / `t`.
  A string written in braces counts too, directly or behind `? :`, `||`,
  `??` and `&&`: `{isOpen ? "Open" : "Closed"}` and
  `placeholder={name || "Unknown"}` are both flagged.
  Plain string literals in ordinary code (`console.error`, `logger.*`,
  thrown Errors) are never candidates, so logs can't be flagged. Options:
  `{ attributes: [...], allowedStrings: ["Acme"] }` (brand names and other
  never-translated strings), plus standard `eslint-disable` escapes.
- `no-block-in-trans` — `<Trans>` wraps phrasing content only: block-level
  elements (`div`, `p`, `section`, ...) and nested `<Trans>` are errors. This
  is the guard rail against wrapping whole pages.
