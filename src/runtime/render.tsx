import React, { type ReactElement, type ReactNode } from "react";
import type { MessageNode } from "../shared/message";
import type { WordSpan } from "../shared/speech";
import { pseudoize } from "./pseudo";

/**
 * Word-highlight state threaded through a render. The words are split once
 * from the whole text of the message, the way the voice command splits
 * them, so word N on screen is word N in the audio whatever elements the
 * text is wrapped in. Each text node then wraps the part of each word that
 * falls inside it: a word that crosses an element boundary ("guide" inside
 * a link, its full stop after it) becomes two spans with the same number.
 * The spans whose number equals `active` carry data-voice-active for the
 * app's CSS.
 */
export interface WordHighlight {
  active: number | null;
  /** Every word of the rendered text, positioned in that text. */
  spans: WordSpan[];
  /** How much of the rendered text has been written so far. */
  offset: number;
  /** The first word that can still reach into the text to come. */
  next: number;
}

export interface RenderOptions {
  locale: string;
  values?: Record<string, unknown>;
  /** Semantic tag name -> the original React element to clone. */
  tags?: Record<string, ReactElement>;
  pseudo?: boolean;
  words?: WordHighlight;
}

/** One text node of the message: wrap the part of each word that lies in it. */
function renderWords(
  text: string,
  words: WordHighlight,
  keyBase: number,
): ReactNode[] {
  const out: ReactNode[] = [];
  const start = words.offset;
  const end = start + text.length;
  let cursor = start;
  let index = words.next;
  while (index < words.spans.length && words.spans[index].start < end) {
    const span = words.spans[index];
    const from = Math.max(span.start, start);
    const to = Math.min(span.end, end);
    if (to > from) {
      if (from > cursor) out.push(text.slice(cursor - start, from - start));
      out.push(
        <span
          key={`${keyBase}-${index}`}
          data-voice-word={index}
          {...(words.active === index ? { "data-voice-active": "" } : {})}
        >
          {text.slice(from - start, to - start)}
        </span>,
      );
      cursor = to;
    }
    // A word that runs past this text node is finished by the next one.
    if (span.end > end) break;
    index++;
  }
  words.next = index;
  if (cursor < end) out.push(text.slice(cursor - start));
  words.offset = end;
  return out;
}

/**
 * The text a message renders, in order: its text nodes, with tags
 * flattened and the plural/select branch that will be shown. Placeholder
 * values and formatted numbers are not part of it. For a static message
 * this is the same text the voice command speaks.
 */
export function renderedText(
  nodes: MessageNode[],
  opts: Pick<RenderOptions, "locale" | "values">,
): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        out += node.value;
        break;
      case "tag":
        out += renderedText(node.children, opts);
        break;
      case "plural":
      case "select":
        out += renderedText(
          selectBranch(
            node.options,
            node.type,
            opts.values?.[node.name],
            opts.locale,
          ),
          opts,
        );
        break;
    }
  }
  return out;
}

function selectBranch(
  options: { selector: string; value: MessageNode[] }[],
  kind: "plural" | "select",
  raw: unknown,
  locale: string,
): MessageNode[] {
  if (kind === "plural") {
    const value = Number(raw);
    const exact = options.find((o) => o.selector === `=${value}`);
    if (exact) return exact.value;
    let category = "other";
    try {
      category = new Intl.PluralRules(locale).select(value);
    } catch {
      // Unknown locale tag — fall through to "other".
    }
    const branch =
      options.find((o) => o.selector === category) ??
      options.find((o) => o.selector === "other");
    return branch ? branch.value : [];
  }
  const key = String(raw);
  const branch =
    options.find((o) => o.selector === key) ??
    options.find((o) => o.selector === "other");
  return branch ? branch.value : [];
}

/** Render a parsed message to React nodes. */
export function renderToReact(
  nodes: MessageNode[],
  opts: RenderOptions,
  pluralValue?: number,
): ReactNode[] {
  const out: ReactNode[] = [];
  nodes.forEach((node, index) => {
    switch (node.type) {
      case "text":
        if (opts.words && !opts.pseudo) {
          out.push(...renderWords(node.value, opts.words, index));
        } else {
          out.push(opts.pseudo ? pseudoize(node.value) : node.value);
        }
        break;
      case "arg": {
        const value = opts.values?.[node.name];
        out.push(value as ReactNode);
        break;
      }
      case "pound":
        out.push(
          pluralValue === undefined
            ? "#"
            : formatPluralNumber(pluralValue, opts.locale),
        );
        break;
      case "tag": {
        const original = opts.tags?.[node.name];
        const children = renderToReact(node.children, opts, pluralValue);
        if (original) {
          out.push(
            node.children.length
              ? React.cloneElement(original, { key: index }, ...children)
              : React.cloneElement(original, { key: index }),
          );
        } else {
          // Tag has no matching element (translation drifted) — render the
          // content unstyled rather than dropping words.
          out.push(<React.Fragment key={index}>{children}</React.Fragment>);
        }
        break;
      }
      case "plural":
      case "select": {
        const raw = opts.values?.[node.name];
        const branch = selectBranch(node.options, node.type, raw, opts.locale);
        const value = node.type === "plural" ? Number(raw) : pluralValue;
        out.push(
          <React.Fragment key={index}>
            {renderToReact(branch, opts, value)}
          </React.Fragment>,
        );
        break;
      }
    }
  });
  return out;
}

/** Render a parsed message to a plain string (the t() path). */
export function renderToString(
  nodes: MessageNode[],
  opts: RenderOptions,
  pluralValue?: number,
): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        out += opts.pseudo ? pseudoize(node.value) : node.value;
        break;
      case "arg": {
        const value = opts.values?.[node.name];
        out += value === undefined || value === null ? "" : String(value);
        break;
      }
      case "pound":
        out +=
          pluralValue === undefined
            ? "#"
            : formatPluralNumber(pluralValue, opts.locale);
        break;
      case "tag":
        // Tags carry no meaning in plain strings — keep the words.
        out += renderToString(node.children, opts, pluralValue);
        break;
      case "plural":
      case "select": {
        const raw = opts.values?.[node.name];
        const branch = selectBranch(node.options, node.type, raw, opts.locale);
        const value = node.type === "plural" ? Number(raw) : pluralValue;
        out += renderToString(branch, opts, value);
        break;
      }
    }
  }
  return out;
}

function formatPluralNumber(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale).format(value);
  } catch {
    return String(value);
  }
}
