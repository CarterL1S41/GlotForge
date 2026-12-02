# GlotForge documentation

The [README](../README.md) says what GlotForge is. These pages are the
detail.

| Page                                                  | What is in it                                                                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [How it fits together](./how-it-works.md)             | The pieces, where translations live, and why they are committed                                                              |
| [Setup in a Next.js app](./frameworks/nextjs.md)      | Install, the config, the loader, the provider and the no-flash recipe, the ESLint rules                                      |
| [Reference](./reference.md)                           | `<Trans>`, `<Plural>`, `t`, `msg`, formatting, the CLI, providers and models, devtools and the pseudo-locale                 |
| [Config options](./config.md)                         | Every option of `i18n.config.json`, with its default                                                                         |
| [Spoken audio](./voice.md)                            | Voice config, speech models, credentials, running `glotforge voice`, clips in a bucket, playing audio with word highlighting |
| [GlotForge and Lingui](./comparisons/lingui.md)       | What the two share, what GlotForge adds, where Lingui is ahead, and which to pick                                            |
| [GlotForge and next-intl](./comparisons/next-intl.md) | Running a multilingual app against getting the translations made, and which to pick                                          |
| [Basic example](../examples/basic/README.md)          | Real output for eight strings: ten languages, 22 audio clips, and the exact prompt sent                                      |
| [Development and releases](./development.md)          | Working on GlotForge itself, and how a release is cut                                                                        |
| [Benchmarks](../benchmarks/README.md)                 | The language weights behind the cost estimate, and the script that measures them                                             |

New to it? Set it up first, then read "Writing translatable code" in the
reference.
