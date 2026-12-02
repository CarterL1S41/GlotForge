# Contributing to GlotForge

Thanks for looking. I maintain GlotForge alone, so the most useful thing you
can do is make a change easy to say yes to.

## What is welcome

- **Bug fixes**, with a test that fails before the fix.
- **Docs**: a correction, a clearer explanation, a missing example.
- **Weights for another tokenizer.** Run the benchmark script against a
  model that has no weights file yet and send the file. See
  [benchmarks](./benchmarks/README.md).
- **Support for more frameworks.** GlotForge has only run on Next.js. A
  report of what happens elsewhere is a contribution too.

For anything bigger than a fix, please
[open an issue](https://github.com/CarterL1S41/GlotForge/issues) first and
say what you have in mind. I would rather talk it through than turn down
work you have already done.

## Working on it

Branch from `develop`, and open your pull request against `develop`.

```
npm install
npm run format
npm run typecheck
npm test
npm run build
```

`npm run format` tidies your changes with Prettier, so run it before you
commit. CI checks the formatting, the types, the tests and the build, and
all four have to pass. A change to behaviour comes with a test for it. Node
22 or later is needed to run the tests.

Your first pull request's CI run waits for me to approve it. That is a
setting, not a stall.

## Four things that do not change casually

Every catalog a project has committed depends on these, so a change to any
of them breaks existing apps:

- `hashMessage`: every catalog key comes from it.
- The canonical form of a message, in `src/shared/canonical.ts`.
- The message grammar, in `src/shared/message.ts`.
- Word and sentence splitting, in `src/shared/speech.ts`: the word numbers
  in audio catalogs depend on it.

If your change touches one of them, say so at the top of the pull request.

## Security

Please do not open a public issue for a security problem. See
[SECURITY.md](./SECURITY.md).

## Conduct and license

By taking part you agree to the [code of conduct](./CODE_OF_CONDUCT.md).
Contributions are released under the project's [MIT license](./LICENSE).
