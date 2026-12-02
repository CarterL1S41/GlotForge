import { describe, expect, it } from "vitest";
import { hashMessage } from "../../src/shared/hash";

/**
 * hashMessage is the catalog key. Every committed catalog in every app
 * depends on these exact values, so the pinned hashes below must never
 * change. If one does, the hash function changed and every catalog is
 * orphaned.
 */

describe("hashMessage", () => {
  it("gives the same hash for the same message", () => {
    expect(hashMessage("Save your changes")).toBe(
      hashMessage("Save your changes"),
    );
    expect(hashMessage("Wire", "wire as in wire request")).toBe(
      hashMessage("Wire", "wire as in wire request"),
    );
  });

  it("gives different hashes for different messages", () => {
    expect(hashMessage("Save")).not.toBe(hashMessage("Save."));
    expect(hashMessage("Save")).not.toBe(hashMessage("save"));
    expect(hashMessage("Save")).not.toBe(hashMessage("Save "));
  });

  it("includes the context in the hash", () => {
    const bare = hashMessage("Post");
    const verb = hashMessage("Post", "verb, as in publish a post");
    const noun = hashMessage("Post", "noun, a blog post");
    expect(verb).not.toBe(bare);
    expect(noun).not.toBe(bare);
    expect(verb).not.toBe(noun);
  });

  it("treats an empty context as no context", () => {
    expect(hashMessage("Post", "")).toBe(hashMessage("Post"));
    expect(hashMessage("Post", undefined)).toBe(hashMessage("Post"));
  });

  it("joins message and context with the unit separator", () => {
    expect(hashMessage("Post", "verb")).toBe(hashMessage("Post\x1fverb"));
    // A plain space or nothing at all would let these collide.
    expect(hashMessage("Post", "verb")).not.toBe(hashMessage("Post verb"));
    expect(hashMessage("Post", "verb")).not.toBe(hashMessage("Postverb"));
  });

  it("returns a short lowercase base-36 string", () => {
    const samples = [
      "",
      "a",
      "Save your changes before leaving.",
      "Contact <link>our team</link> before <bold>Friday</bold>",
      "{value, plural, one {# item} other {# items}}",
      "保存",
      "x".repeat(5000),
    ];
    for (const sample of samples) {
      const hash = hashMessage(sample);
      expect(hash).toMatch(/^[0-9a-z]+$/);
      // 53 bits in base 36 is at most 11 characters.
      expect(hash.length).toBeLessThanOrEqual(11);
    }
  });

  it("keeps the pinned hashes", () => {
    expect(hashMessage("")).toMatchInlineSnapshot(`"22tbks0jvuo"`);
    expect(hashMessage("Save")).toMatchInlineSnapshot(`"w5mcfneivs"`);
    expect(
      hashMessage("Save your changes before leaving."),
    ).toMatchInlineSnapshot(`"2g4p4ueiuf2"`);
    expect(hashMessage("Welcome back, {firstName}")).toMatchInlineSnapshot(
      `"1wyi3vdpibw"`,
    );
    expect(
      hashMessage("Contact <link>our team</link> before <bold>Friday</bold>"),
    ).toMatchInlineSnapshot(`"2a5gq1q0hsx"`);
    expect(
      hashMessage(
        "{value, plural, =0 {No items} one {# item} other {# items}}",
      ),
    ).toMatchInlineSnapshot(`"dx3i6uwaql"`);
    expect(hashMessage("Price: \\{amount\\}")).toMatchInlineSnapshot(
      `"2clykaimvcj"`,
    );
    expect(hashMessage("保存")).toMatchInlineSnapshot(`"anfja96l75"`);
    expect(hashMessage("Сохранить")).toMatchInlineSnapshot(`"1ebb5yklcp6"`);
    expect(
      hashMessage("Wire", "wire as in wire request"),
    ).toMatchInlineSnapshot(`"craaodr6ob"`);
    expect(
      hashMessage("Post", "verb, as in publish a post"),
    ).toMatchInlineSnapshot(`"vlf36sxpsn"`);
  });
});
