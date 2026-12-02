import { describe, expect, it } from "vitest";
import { alignWords, wordsFromMarks } from "../../src/cli/align";
import type { RecognizedWord } from "../../src/cli/google";
import { splitWords } from "../../src/shared/speech";

/**
 * Word timing is what the read-along highlight follows. alignWords places
 * the words of a sentence onto what Speech-to-Text heard; wordsFromMarks
 * reads the timepoints a voice family returns for SSML marks.
 */

const words = (text: string) => splitWords(text, "en-US");
const heard = (
  text: string,
  startMs: number,
  endMs: number,
): RecognizedWord => ({
  text,
  startMs,
  endMs,
});

describe("alignWords", () => {
  it("gives every word the timing it was heard at", () => {
    expect(
      alignWords(
        words("Welcome to the training."),
        [
          heard("welcome", 0, 400),
          heard("to", 400, 520),
          heard("the", 520, 640),
          heard("training", 640, 1200),
        ],
        1300,
      ),
    ).toEqual([
      { text: "Welcome", startMs: 0, endMs: 400 },
      { text: "to", startMs: 400, endMs: 520 },
      { text: "the", startMs: 520, endMs: 640 },
      { text: "training.", startMs: 640, endMs: 1200 },
    ]);
  });

  it("keeps the written word, punctuation and capitals included", () => {
    const aligned = alignWords(
      words("Hello, World!"),
      [heard("hello", 0, 300), heard("world", 300, 700)],
      800,
    );
    expect(aligned?.map((word) => word.text)).toEqual(["Hello,", "World!"]);
  });

  it("gives a misheard word the timing of what was heard in its place", () => {
    const expected = [
      { text: "Welcome", startMs: 0, endMs: 400 },
      { text: "to", startMs: 400, endMs: 520 },
      { text: "the", startMs: 520, endMs: 640 },
      { text: "training.", startMs: 640, endMs: 1200 },
    ];
    // A near miss.
    expect(
      alignWords(
        words("Welcome to the training."),
        [
          heard("welcome", 0, 400),
          heard("two", 400, 520),
          heard("the", 520, 640),
          heard("training", 640, 1200),
        ],
        1300,
      ),
    ).toEqual(expected);
    // Something unrelated.
    expect(
      alignWords(
        words("Welcome to the training."),
        [
          heard("welcome", 0, 400),
          heard("to", 400, 520),
          heard("banana", 520, 640),
          heard("training", 640, 1200),
        ],
        1300,
      ),
    ).toEqual(expected);
  });

  it("fits a dropped word between its neighbours and flags it", () => {
    expect(
      alignWords(
        words("Welcome to the training."),
        [
          heard("welcome", 0, 400),
          heard("the", 520, 640),
          heard("training", 640, 1200),
        ],
        1300,
      ),
    ).toEqual([
      { text: "Welcome", startMs: 0, endMs: 400 },
      { text: "to", startMs: 400, endMs: 520, estimated: true },
      { text: "the", startMs: 520, endMs: 640 },
      { text: "training.", startMs: 640, endMs: 1200 },
    ]);
  });

  it("shares the opening of a clip between words dropped at the start", () => {
    expect(
      alignWords(words("Please click next"), [heard("next", 600, 900)], 1000),
    ).toEqual([
      { text: "Please", startMs: 0, endMs: 300, estimated: true },
      { text: "click", startMs: 300, endMs: 600, estimated: true },
      { text: "next", startMs: 600, endMs: 900 },
    ]);
  });

  it("runs a word dropped at the end up to the end of the clip", () => {
    expect(
      alignWords(
        words("Click next now"),
        [heard("click", 0, 300), heard("next", 300, 700)],
        1000,
      ),
    ).toEqual([
      { text: "Click", startMs: 0, endMs: 300 },
      { text: "next", startMs: 300, endMs: 700 },
      { text: "now", startMs: 700, endMs: 1000, estimated: true },
    ]);
  });

  it("ignores extra words the recogniser heard", () => {
    expect(
      alignWords(
        words("Click next"),
        [
          heard("click", 0, 300),
          heard("um", 300, 400),
          heard("next", 400, 800),
        ],
        900,
      ),
    ).toEqual([
      { text: "Click", startMs: 0, endMs: 300 },
      { text: "next", startMs: 400, endMs: 800 },
    ]);
  });

  it("returns nothing to time when nothing was heard", () => {
    expect(alignWords(words("Click next"), [], 900)).toBeNull();
  });

  it("returns an empty list for an empty sentence", () => {
    expect(alignWords([], [heard("click", 0, 300)], 900)).toEqual([]);
  });

  describe("offsets past the end of the clip", () => {
    it("ends the last word with the clip when its end is far beyond it", () => {
      expect(
        alignWords(
          words("Click next now"),
          [
            heard("click", 0, 300),
            heard("next", 300, 700),
            heard("now", 700, 90000),
          ],
          1000,
        ),
      ).toEqual([
        { text: "Click", startMs: 0, endMs: 300 },
        { text: "next", startMs: 300, endMs: 700 },
        { text: "now", startMs: 700, endMs: 1000, estimated: true },
      ]);
    });

    it("ends a word at the next one's start when its end is far beyond the clip", () => {
      expect(
        alignWords(
          words("Click next now"),
          [
            heard("click", 0, 300),
            heard("next", 300, 99999),
            heard("now", 700, 950),
          ],
          1000,
        ),
      ).toEqual([
        { text: "Click", startMs: 0, endMs: 300 },
        { text: "next", startMs: 300, endMs: 700, estimated: true },
        { text: "now", startMs: 700, endMs: 950 },
      ]);
    });

    it("shares the gap with a dropped word that follows", () => {
      expect(
        alignWords(
          words("Click next right now"),
          [
            heard("click", 0, 300),
            heard("next", 300, 99999),
            heard("now", 900, 1000),
          ],
          1000,
        ),
      ).toEqual([
        { text: "Click", startMs: 0, endMs: 300 },
        { text: "next", startMs: 300, endMs: 600, estimated: true },
        { text: "right", startMs: 600, endMs: 900, estimated: true },
        { text: "now", startMs: 900, endMs: 1000 },
      ]);
    });

    it("believes an end only slightly past the measured length", () => {
      expect(
        alignWords(
          words("Click next now"),
          [
            heard("click", 0, 300),
            heard("next", 300, 700),
            heard("now", 700, 1200),
          ],
          1000,
        ),
      ).toEqual([
        { text: "Click", startMs: 0, endMs: 300 },
        { text: "next", startMs: 300, endMs: 700 },
        { text: "now", startMs: 700, endMs: 1200 },
      ]);
    });

    it("gives no timing when every word starts beyond the clip", () => {
      expect(
        alignWords(words("Hello"), [heard("hello", 5000, 5400)], 1000),
      ).toBeNull();
    });
  });

  it("never lets a word start before the one before it ends", () => {
    expect(
      alignWords(
        words("Click next"),
        [heard("click", 0, 400), heard("next", 350, 800)],
        900,
      ),
    ).toEqual([
      { text: "Click", startMs: 0, endMs: 400 },
      { text: "next", startMs: 400, endMs: 800 },
    ]);
  });

  it("keeps every result in order", () => {
    const samples: [string, RecognizedWord[], number][] = [
      ["Welcome to the training.", [heard("the", 500, 600)], 1300],
      [
        "Click next right now",
        [heard("now", 100, 200), heard("click", 300, 400)],
        1000,
      ],
      [
        "One two three four",
        [heard("one", 0, 99999), heard("four", 800, 900)],
        1000,
      ],
    ];
    for (const [text, recognised, durationMs] of samples) {
      const aligned = alignWords(words(text), recognised, durationMs);
      expect(aligned).not.toBeNull();
      let previousEnd = 0;
      for (const word of aligned ?? []) {
        expect(word.startMs).toBeGreaterThanOrEqual(previousEnd);
        expect(word.endMs).toBeGreaterThanOrEqual(word.startMs);
        previousEnd = word.endMs;
      }
      expect(aligned?.map((word) => word.text)).toEqual(
        words(text).map((word) => word.text),
      );
    }
  });
});

describe("wordsFromMarks", () => {
  const marks = (entries: [number, number][]) =>
    new Map<number, number>(entries);

  it("starts each word at its mark and ends it at the next", () => {
    expect(
      wordsFromMarks(
        words("Click next now"),
        marks([
          [0, 0],
          [1, 0.3],
          [2, 0.7],
          [3, 1.0],
        ]),
        1100,
      ),
    ).toEqual([
      { text: "Click", startMs: 0, endMs: 300 },
      { text: "next", startMs: 300, endMs: 700 },
      { text: "now", startMs: 700, endMs: 1000 },
    ]);
  });

  it("ends the last word with the clip when there is no closing mark", () => {
    expect(
      wordsFromMarks(
        words("Click next now"),
        marks([
          [0, 0],
          [1, 0.3],
          [2, 0.7],
        ]),
        1100,
      ),
    ).toEqual([
      { text: "Click", startMs: 0, endMs: 300 },
      { text: "next", startMs: 300, endMs: 700 },
      { text: "now", startMs: 700, endMs: 1100 },
    ]);
  });

  it("fills in a missing mark between its neighbours and flags it", () => {
    expect(
      wordsFromMarks(
        words("Click next now"),
        marks([
          [0, 0],
          [2, 0.7],
          [3, 1.0],
        ]),
        1100,
      ),
    ).toEqual([
      { text: "Click", startMs: 0, endMs: 350 },
      { text: "next", startMs: 350, endMs: 700, estimated: true },
      { text: "now", startMs: 700, endMs: 1000 },
    ]);
  });

  it("fills in a missing first or last mark", () => {
    expect(
      wordsFromMarks(
        words("Click next now"),
        marks([
          [1, 0.3],
          [2, 0.7],
          [3, 1.0],
        ]),
        1100,
      ),
    ).toEqual([
      { text: "Click", startMs: 150, endMs: 300, estimated: true },
      { text: "next", startMs: 300, endMs: 700 },
      { text: "now", startMs: 700, endMs: 1000 },
    ]);
    expect(
      wordsFromMarks(
        words("Click next now"),
        marks([
          [0, 0],
          [1, 0.3],
          [3, 1.0],
        ]),
        1100,
      ),
    ).toEqual([
      { text: "Click", startMs: 0, endMs: 300 },
      { text: "next", startMs: 300, endMs: 650 },
      { text: "now", startMs: 650, endMs: 1000, estimated: true },
    ]);
  });

  it("returns nothing when the voice sent no word marks", () => {
    expect(wordsFromMarks(words("Click next now"), marks([]), 1100)).toBeNull();
    // A closing mark alone times no word.
    expect(
      wordsFromMarks(words("Click next now"), marks([[3, 1.0]]), 1100),
    ).toBeNull();
  });

  it("returns an empty list for an empty sentence", () => {
    expect(wordsFromMarks([], marks([[0, 0]]), 1100)).toEqual([]);
  });
});
