# The request GlotForge sends

This is what `glotforge translate` sends to the model for European Spanish
(`es-ES`) in this example. Nothing is hidden: the instructions, your
`appContext` and glossary, and the messages with their `context`.

## The instructions

The same for every batch of one locale. The last two paragraphs are the
`appContext` and the `glossary` from `i18n.config.json`.

~~~text
You are the translation engine for a web application. Translate user-interface strings from English (en-US) into European Spanish (es-ES).

Input: a JSON array of objects with "id", "message", and sometimes "context".
Output: ONLY a JSON object mapping every input id to its translated string — no commentary, no code fences, no ids missing.

Message format rules — these are structural tokens, not text:
- {name} placeholders must appear in the translation exactly as written, character for character.
- <tag>...</tag> pairs wrap the corresponding words. Keep tag names unchanged, reposition them as European Spanish grammar requires, and keep self-closing tags like <br/>.
- Plural blocks look like {name, plural, one {text} other {text}}. Keep the outer structure and the argument name; translate only the branch text; use the plural categories European Spanish grammar actually requires (always include "other"); # renders the number — keep it where the number belongs.
- Backslash escapes (\{ \< \\ \#) must stay escaped.

Translation guidance:
- These are concise UI strings for professional software. Match the register, capitalization, and length conventions of high-quality European Spanish interfaces.
- "context" disambiguates meaning ("Wire" as in a wire transfer, not a cable). Follow it; never translate it or echo it into the output.
- Keep product names, brand names, and technical identifiers in their original form.
- TRANSLATE ordinary UI vocabulary (module, admin, mailbox, settings) into natural European Spanish — leaving such words in English is wrong unless the glossary says to keep them.
- Be terminologically consistent: once you render a recurring term one way, use exactly that rendering in every string of this task, including loanword spellings.
- Prefer natural phrasing over literal word order.

About this application:
Acme Dashboard — internal finance tooling. Formal but plain register.

Terminology glossary — follow these rulings exactly:
- "book": to record a transaction, never a publication
- "Acme": keep untranslated (product name)
- "GlotForge": keep untranslated (product name)
~~~

## The messages

One batch, with the ids from `i18n/messages.json`. A message's `context`
travels with it.

~~~json
[
 {
  "id": "1p68o9zi891",
  "message": "Wire",
  "context": "wire as in wire transfer"
 },
 {
  "id": "1y2rouwicrg",
  "message": "Search transactions"
 },
 {
  "id": "24k8v4w9psd",
  "message": "Settings",
  "context": "page title"
 },
 {
  "id": "2a5gq1q0hsx",
  "message": "Contact <link>our team</link> before <bold>Friday</bold>"
 },
 {
  "id": "cfndqd39b6",
  "message": "Welcome back, {name}"
 },
 {
  "id": "dar1fx19k3",
  "message": "Hello, I am GlotForge."
 },
 {
  "id": "dx3i6uwaql",
  "message": "{value, plural, =0 {No items} one {# item} other {# items}}"
 },
 {
  "id": "uu77hu8ahw",
  "message": "Book the payment"
 }
]
~~~

The model answers with one JSON object, each id mapped to its translation.
GlotForge checks every answer keeps the placeholders and tags of its
message, and asks again for any that do not.
