# Development and releases

## Releases

Branches: `develop` (integration) → `main` (release). CI (formatting, typecheck,
tests and build) runs on pushes and PRs to both. To release, merge to `main`, bump `version`
in package.json, add the entry to [CHANGELOG.md](../CHANGELOG.md), then:

```
git tag v2.0.0
git push origin v2.0.0
```

The release workflow verifies the tag matches package.json and publishes to
the public npm registry through npm Trusted Publishing (GitHub OIDC with
provenance; no stored token).

## Development

```
npm install
npm run format
npm run typecheck
npm test
npm run build
```

Things that must never change casually: `hashMessage` (every catalog key
depends on it), the canonicalization rules in `src/shared/canonical.ts`, the
message grammar, and the word/sentence splitting in `src/shared/speech.ts`
(word indices in audio catalogs depend on it) — all are shared contracts
between the extractor, the loader, the voice command, and the runtime.
