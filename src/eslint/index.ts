/**
 * ESLint plugin — the enforcement layer that makes coverage structural:
 *
 *   no-bare-text      bare JSX text (and watched attributes like placeholder/
 *                     aria-label) must go through <Trans> / t — untranslated
 *                     UI text cannot merge. A string written in braces
 *                     counts too, directly or behind ?:, ||, ?? and &&.
 *   no-block-in-trans <Trans> is for chunks, not layout: block-level elements
 *                     (div/p/section/...) and nested <Trans> are errors.
 *
 * Plain string literals in ordinary code (console.error, logger.*, thrown
 * Errors, API payloads) are never candidates — only JSX text nodes and the
 * configured attribute list are examined, so logs can't be flagged.
 *
 * Flat config usage (eslint.config.mjs):
 *
 *   import glotforge from "glotforge/eslint";
 *   export default [
 *     glotforge.configs.recommended,
 *     // or configure manually:
 *     // { plugins: { "glotforge": glotforge },
 *     //   rules: { "glotforge/no-bare-text": ["error", { attributes: [...] }] } }
 *   ];
 */

// Minimal structural types so the plugin compiles without eslint installed
// (eslint is an optional peer). ESLint only needs these shapes at runtime.
interface EstreeNode {
  type: string;
  parent?: EstreeNode;
  [key: string]: unknown;
}

interface RuleContext {
  options: unknown[];
  report(descriptor: {
    node: EstreeNode;
    messageId: string;
    data?: Record<string, string>;
  }): void;
}

interface RuleModule {
  meta: {
    type: string;
    docs: { description: string };
    schema: unknown[];
    messages: Record<string, string>;
  };
  create(context: RuleContext): Record<string, (node: EstreeNode) => void>;
}

const DEFAULT_ATTRIBUTES = [
  "placeholder",
  "aria-label",
  "aria-description",
  "aria-roledescription",
  "aria-valuetext",
  "title",
  "alt",
  "label",
];

const BLOCK_ELEMENTS = new Set([
  "div",
  "p",
  "section",
  "article",
  "main",
  "aside",
  "header",
  "footer",
  "nav",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "form",
  "fieldset",
  "legend",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
  "dl",
  "dt",
  "dd",
  "figure",
  "figcaption",
  "hr",
  "address",
  "details",
  "summary",
  "dialog",
]);

function jsxElementName(node: EstreeNode): string | null {
  const opening = (node.openingElement ?? node) as EstreeNode | undefined;
  const name = opening?.name as EstreeNode | undefined;
  if (!name) return null;
  if (name.type === "JSXIdentifier") return name.name as string;
  if (name.type === "JSXMemberExpression") {
    const property = name.property as EstreeNode | undefined;
    return (property?.name as string) ?? null;
  }
  return null;
}

function hasAncestorTrans(node: EstreeNode): boolean {
  let current = node.parent;
  while (current) {
    if (current.type === "JSXElement") {
      const name = jsxElementName(current);
      if (name === "Trans" || name === "Plural") return true;
    }
    current = current.parent;
  }
  return false;
}

/** Letters in any script — punctuation-only or numeric text is not copy. */
function hasLetters(text: string): boolean {
  return /\p{L}/u.test(text);
}

/**
 * The strings an expression can turn out to be, as they are written:
 * a string or an untagged template, and those reached through ?:, ||, ??
 * and &&. `cond ? "Open" : "Closed"` has two; `t("Open")` has none.
 */
function stringLeaves(
  node: EstreeNode | null | undefined,
  leaves: EstreeNode[] = [],
): EstreeNode[] {
  if (!node) return leaves;
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") leaves.push(node);
      break;
    case "TemplateLiteral":
      leaves.push(node);
      break;
    case "ConditionalExpression":
      stringLeaves(node.consequent as EstreeNode, leaves);
      stringLeaves(node.alternate as EstreeNode, leaves);
      break;
    case "LogicalExpression":
      // `a && "text"` renders the right side; `a || "text"` and
      // `a ?? "text"` can render either.
      if (node.operator !== "&&") stringLeaves(node.left as EstreeNode, leaves);
      stringLeaves(node.right as EstreeNode, leaves);
      break;
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
      stringLeaves(node.expression as EstreeNode, leaves);
      break;
  }
  return leaves;
}

/** The text of a string or of a template's written parts. */
function leafText(leaf: EstreeNode): string {
  if (leaf.type === "Literal") return String(leaf.value ?? "");
  const quasis = (leaf.quasis ?? []) as EstreeNode[];
  return quasis.map((q) => (q.value as { raw?: string })?.raw ?? "").join("");
}

const noBareText: RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "User-facing text must be translatable: JSX text belongs inside <Trans>, watched attributes must use t`...`",
    },
    schema: [
      {
        type: "object",
        properties: {
          attributes: { type: "array", items: { type: "string" } },
          allowedStrings: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      bareText:
        "Bare text in JSX — wrap it in <Trans> so it can be translated.",
      bareAttribute:
        'User-facing attribute "{{attribute}}" has an untranslated string — use t`...`.',
      bareExpression:
        "String in a JSX expression — use t`...` or wrap the text in <Trans> so it can be translated.",
    },
  },
  create(context) {
    const options = (context.options[0] ?? {}) as {
      attributes?: string[];
      allowedStrings?: string[];
    };
    const attributes = new Set(options.attributes ?? DEFAULT_ATTRIBUTES);
    const allowed = new Set(options.allowedStrings ?? []);

    /** A written string that would reach the screen untranslated. */
    const untranslated = (leaf: EstreeNode): boolean => {
      const text = leafText(leaf);
      return hasLetters(text) && !allowed.has(text.trim());
    };

    return {
      JSXText(node) {
        const text = String(node.value ?? "");
        if (!hasLetters(text)) return;
        if (allowed.has(text.trim())) return;
        if (hasAncestorTrans(node)) return;
        context.report({ node, messageId: "bareText" });
      },
      JSXExpressionContainer(node) {
        // Only an expression rendered as text: a child of an element or a
        // fragment. An attribute's expression is handled with its attribute.
        const parent = node.parent;
        if (
          !parent ||
          (parent.type !== "JSXElement" && parent.type !== "JSXFragment")
        )
          return;
        // Inside <Trans> a string in braces is extracted as literal text.
        if (hasAncestorTrans(node)) return;
        for (const leaf of stringLeaves(node.expression as EstreeNode)) {
          if (untranslated(leaf))
            context.report({ node: leaf, messageId: "bareExpression" });
        }
      },
      JSXAttribute(node) {
        const name = node.name as EstreeNode | undefined;
        if (!name || name.type !== "JSXIdentifier") return;
        const attrName = name.name as string;
        if (!attributes.has(attrName)) return;
        let value = node.value as EstreeNode | null | undefined;
        if (!value) return;
        if (value.type === "JSXExpressionContainer") {
          value = value.expression as EstreeNode;
        }
        if (!value) return;
        // t`...` arrives as a TaggedTemplateExpression and t("...") as a
        // call, so neither is a leaf here.
        for (const leaf of stringLeaves(value)) {
          if (untranslated(leaf)) {
            context.report({
              node: leaf,
              messageId: "bareAttribute",
              data: { attribute: attrName },
            });
          }
        }
      },
    };
  },
};

const noBlockInTrans: RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "<Trans> wraps chunks of copy, not page structure: no block-level elements or nested <Trans> inside it",
    },
    schema: [],
    messages: {
      blockElement:
        "<{{element}}> is a block-level element — <Trans> wraps phrasing content only. Move <Trans> inside it.",
      nestedTrans: "<Trans> cannot be nested inside another <Trans>.",
    },
  },
  create(context) {
    return {
      JSXElement(node) {
        const name = jsxElementName(node);
        if (!name) return;
        if (!hasAncestorTrans(node)) return;
        if (name === "Trans") {
          context.report({ node, messageId: "nestedTrans" });
          return;
        }
        if (BLOCK_ELEMENTS.has(name)) {
          context.report({
            node,
            messageId: "blockElement",
            data: { element: name },
          });
        }
      },
    };
  },
};

// The package's own version, read where it is kept, so the plugin never
// reports a stale one.
const { version } = require("../../package.json") as { version: string };

const plugin = {
  meta: {
    name: "glotforge",
    version,
  },
  rules: {
    "no-bare-text": noBareText,
    "no-block-in-trans": noBlockInTrans,
  },
  configs: {} as Record<string, unknown>,
};

plugin.configs.recommended = {
  name: "glotforge/recommended",
  files: ["**/*.{jsx,tsx}"],
  plugins: { glotforge: plugin },
  rules: {
    "glotforge/no-bare-text": "error",
    "glotforge/no-block-in-trans": "error",
  },
};

export = plugin;
