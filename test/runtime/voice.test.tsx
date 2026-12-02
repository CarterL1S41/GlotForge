import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  I18nProvider,
  useI18n,
  type I18nProviderProps,
} from "../../src/runtime/context";
import {
  resolveVoice,
  timedWordSpans,
  useVoice,
  useVoicePlayer,
  useVoiceVariants,
  voiceWordAt,
  wordSpansFromClips,
  type ResolvedVoiceClip,
  type VoicePlayerOptions,
  type VoiceRef,
} from "../../src/runtime/voice";
import { hashMessage } from "../../src/shared/hash";
import type {
  VoiceClip,
  VoiceEntry,
  VoiceManifest,
  VoiceWord,
} from "../../src/shared/types";
import { deferred, resetBrowser } from "../helpers/browser";

/**
 * The player turns an audio catalog entry into sound and a moving
 * highlight: clips played one after another, and the index of the word
 * being spoken reported as playback moves.
 */

/* ------------------------------ the catalog ------------------------------ */

const word = (text: string, startMs: number, endMs: number): VoiceWord => ({
  text,
  startMs,
  endMs,
});

/**
 * Two messages for a locale. "intro" (h1) has two word-timed clips in two
 * voices; "solo" (h2) has one clip, one voice, and no word timing.
 */
function manifestFor(locale: string): VoiceManifest {
  const intro = (
    variant: string,
    voice: string,
    durations: [number, number],
  ): VoiceEntry => ({
    voice,
    format: "MP3",
    speakingRate: 1,
    timing: "align",
    clips: [
      {
        file: `${locale}/h1-${variant}-0.mp3`,
        text: "Welcome to the training.",
        durationMs: durations[0],
        words: [
          word("Welcome", 0, 400),
          word("to", 400, 600),
          word("the", 600, 800),
          word("training.", 900, 1600),
        ],
      },
      {
        file: `${locale}/h1-${variant}-1.mp3`,
        text: "Click next.",
        durationMs: durations[1],
        words: [word("Click", 100, 500), word("next.", 500, 1200)],
      },
    ],
  });
  return {
    variants: ["female", "male"],
    keys: { intro: "h1", solo: "h2" },
    entries: {
      h1: {
        female: intro("female", "Aoede", [2000, 1500]),
        male: intro("male", "Charon", [2200, 1700]),
      },
      h2: {
        female: {
          voice: "Aoede",
          format: "MP3",
          speakingRate: 1,
          timing: "sentence",
          clips: [
            {
              file: `${locale}/h2-female-0.mp3`,
              text: "Thank you.",
              durationMs: 1000,
            },
          ],
        },
      },
    },
  };
}

const MANIFEST = manifestFor("en-US");

/* ------------------------- stand-ins for the browser ------------------------- */

type Listener = () => void;

/** An audio element the test moves by hand. */
class FakeAudio {
  static instances: FakeAudio[] = [];
  src = "";
  currentTime = 0;
  paused = true;
  ended = false;
  playbackRate = 1;
  volume = 1;
  preload = "";
  crossOrigin: string | null = null;
  readyState = 0;
  /** Make the next play() fail, as a browser does when autoplay is blocked. */
  playBlocked = false;
  loads = 0;
  private listeners = new Map<string, Map<Listener, boolean>>();

  constructor() {
    FakeAudio.instances.push(this);
  }

  addEventListener(
    type: string,
    listener: Listener,
    options?: { once?: boolean },
  ): void {
    const list = this.listeners.get(type) ?? new Map<Listener, boolean>();
    list.set(listener, Boolean(options?.once));
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    const list = this.listeners.get(type);
    if (!list) return;
    for (const [listener, once] of [...list]) {
      if (once) list.delete(listener);
      listener();
    }
  }

  load(): void {
    this.loads++;
    this.currentTime = 0;
    this.ended = false;
    this.paused = true;
    this.readyState = 0;
  }

  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }

  play(): Promise<void> {
    if (this.playBlocked) return Promise.reject(new Error("autoplay blocked"));
    this.paused = false;
    this.ended = false;
    this.emit("play");
    return Promise.resolve();
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.emit("pause");
  }

  /** The clip's metadata has arrived, so it can be seeked. */
  loaded(): void {
    this.readyState = 4;
    this.emit("loadedmetadata");
  }

  /** The clip played to its end, the way a browser reports it. */
  finish(): void {
    this.ended = true;
    this.paused = true;
    this.emit("pause");
    this.emit("ended");
  }
}

/** Web Audio, as far as the player uses it. */
class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state = "suspended";
  destination = {};
  gain = { gain: { value: 1 }, connect: (target: unknown) => target };
  resumed = 0;
  closed = 0;

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createGain() {
    return this.gain;
  }

  createMediaElementSource(_element: unknown) {
    return { connect: (target: unknown) => target };
  }

  resume(): Promise<void> {
    this.resumed++;
    this.state = "running";
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.closed++;
    return Promise.resolve();
  }
}

const frames = new Map<number, (time: number) => void>();
let nextFrame = 0;

beforeEach(() => {
  FakeAudio.instances = [];
  FakeAudioContext.instances = [];
  frames.clear();
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("requestAnimationFrame", (callback: (time: number) => void) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames.delete(id);
  });
});

afterEach(() => {
  // Unmount first, while the stand-ins are still in place.
  resetBrowser();
  vi.unstubAllGlobals();
});

/** Let one animation frame pass: the player samples the position once. */
function tick(): void {
  const pending = [...frames.values()];
  frames.clear();
  act(() => {
    for (const callback of pending) callback(0);
  });
}

/* -------------------------------- harness -------------------------------- */

const loadManifest = async (locale: string) => manifestFor(locale);

interface HarnessProps {
  voiceKey: VoiceRef | null;
  options?: VoicePlayerOptions;
}

/** Mount a player inside a provider and wait for its audio catalog. */
async function mountPlayer(
  props: HarnessProps = { voiceKey: "intro" },
  provider: Partial<I18nProviderProps> = {},
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider
      locales={["en-US", "es-ES"]}
      initialLocale="en-US"
      loadVoiceManifest={loadManifest}
      {...provider}
    >
      {children}
    </I18nProvider>
  );
  const hook = renderHook(
    ({ voiceKey, options }: HarnessProps) => ({
      player: useVoicePlayer(voiceKey, options),
      i18n: useI18n(),
    }),
    { wrapper, initialProps: props },
  );
  await waitFor(() =>
    expect(hook.result.current.i18n.voiceStatus).toBe("ready"),
  );
  const audio = FakeAudio.instances[FakeAudio.instances.length - 1];
  const player = () => hook.result.current.player;
  return { ...hook, audio, player };
}

const FEMALE_0 = "/audio/i18n/en-US/h1-female-0.mp3";
const FEMALE_1 = "/audio/i18n/en-US/h1-female-1.mp3";
const MALE_0 = "/audio/i18n/en-US/h1-male-0.mp3";

/* ------------------------------ resolveVoice ------------------------------ */

describe("resolveVoice", () => {
  it("finds a message by its voice key, with clips ready to play", () => {
    const voice = resolveVoice(MANIFEST, "intro");
    expect(voice?.id).toBe("h1");
    expect(voice?.variant).toBe("female");
    expect(voice?.entry.voice).toBe("Aoede");
    expect(voice?.clips.map((clip) => clip.url)).toEqual([FEMALE_0, FEMALE_1]);
    expect(voice?.clips.map((clip) => clip.text)).toEqual([
      "Welcome to the training.",
      "Click next.",
    ]);
  });

  it("places each clip on the message's timeline and word count", () => {
    const voice = resolveVoice(MANIFEST, "intro");
    expect(voice?.clips.map((clip) => clip.wordOffset)).toEqual([0, 4]);
    expect(voice?.clips.map((clip) => clip.offsetMs)).toEqual([0, 2000]);
    expect(voice?.wordCount).toBe(6);
    expect(voice?.durationMs).toBe(3500);
  });

  it("finds a message by hash or by a descriptor", () => {
    expect(resolveVoice(MANIFEST, "h1")?.id).toBe("h1");
    expect(resolveVoice(MANIFEST, { id: "h1" })?.id).toBe("h1");

    const done = hashMessage("Done.");
    const doneInContext = hashMessage("Done.", "button");
    const byMessage: VoiceManifest = {
      variants: ["default"],
      keys: {},
      entries: {
        [done]: { default: MANIFEST.entries.h2.female },
        [doneInContext]: { default: MANIFEST.entries.h2.female },
      },
    };
    expect(resolveVoice(byMessage, { message: "Done." })?.id).toBe(done);
    expect(
      resolveVoice(byMessage, { message: "Done.", context: "button" })?.id,
    ).toBe(doneInContext);
  });

  it("gives nothing for a message with no audio, or with no catalog", () => {
    expect(resolveVoice(MANIFEST, "unknown")).toBeNull();
    expect(resolveVoice(MANIFEST, { id: "unknown" })).toBeNull();
    expect(resolveVoice(MANIFEST, {})).toBeNull();
    expect(resolveVoice(MANIFEST, null)).toBeNull();
    expect(resolveVoice(null, "intro")).toBeNull();
    expect(resolveVoice(undefined, "intro")).toBeNull();
  });

  it("uses the preferred variant when the entry has it", () => {
    const voice = resolveVoice(MANIFEST, "intro", { variant: "male" });
    expect(voice?.variant).toBe("male");
    expect(voice?.entry.voice).toBe("Charon");
    expect(voice?.clips[0].url).toBe(MALE_0);
    expect(voice?.durationMs).toBe(3900);
  });

  it("falls back to the locale's first variant", () => {
    expect(resolveVoice(MANIFEST, "intro", { variant: "robot" })?.variant).toBe(
      "female",
    );
    expect(resolveVoice(MANIFEST, "intro", { variant: null })?.variant).toBe(
      "female",
    );
    // "solo" was only generated in the female voice.
    expect(resolveVoice(MANIFEST, "solo", { variant: "male" })?.variant).toBe(
      "female",
    );
  });

  it("takes the first variant the entry actually has, in the locale's order", () => {
    const onlyMale: VoiceManifest = {
      variants: ["female", "male"],
      keys: {},
      entries: { h9: { male: MANIFEST.entries.h1.male } },
    };
    expect(resolveVoice(onlyMale, "h9")?.variant).toBe("male");
  });

  it("builds clip addresses from the base it is given", () => {
    const at = (audioBaseUrl: string) =>
      resolveVoice(MANIFEST, "intro", { audioBaseUrl })?.clips[0].url;
    expect(at("/media")).toBe("/media/en-US/h1-female-0.mp3");
    expect(at("/media/")).toBe("/media/en-US/h1-female-0.mp3");
    expect(at("https://cdn.example.com/audio/")).toBe(
      "https://cdn.example.com/audio/en-US/h1-female-0.mp3",
    );
  });

  it("reports no words for an entry without word timing", () => {
    const voice = resolveVoice(MANIFEST, "solo");
    expect(voice?.wordCount).toBe(0);
    expect(voice?.durationMs).toBe(1000);
    expect(voice?.clips[0].words).toBeUndefined();
  });
});

describe("voiceWordAt", () => {
  const [first, second] = resolveVoice(MANIFEST, "intro")
    ?.clips as ResolvedVoiceClip[];

  it("gives the word being spoken", () => {
    expect(voiceWordAt(first, 0)).toBe(0);
    expect(voiceWordAt(first, 399)).toBe(0);
    expect(voiceWordAt(first, 400)).toBe(1);
    expect(voiceWordAt(first, 700)).toBe(2);
    expect(voiceWordAt(first, 1000)).toBe(3);
  });

  it("gives nothing in a gap between words or after the last one", () => {
    expect(voiceWordAt(first, 850)).toBeNull();
    expect(voiceWordAt(first, 1600)).toBeNull();
    expect(voiceWordAt(first, 5000)).toBeNull();
  });

  it("gives nothing before the first word starts", () => {
    expect(voiceWordAt(second, 50)).toBeNull();
  });

  it("counts across the whole message, not from the start of the clip", () => {
    expect(voiceWordAt(second, 100)).toBe(4);
    expect(voiceWordAt(second, 600)).toBe(5);
  });

  it("gives nothing for a clip without word timing", () => {
    const [untimed] = resolveVoice(MANIFEST, "solo")
      ?.clips as ResolvedVoiceClip[];
    expect(voiceWordAt(untimed, 500)).toBeNull();
    const empty: ResolvedVoiceClip = {
      ...(untimed as VoiceClip),
      url: "",
      wordOffset: 0,
      offsetMs: 0,
      words: [],
    };
    expect(voiceWordAt(empty, 500)).toBeNull();
  });
});

/* --------------------------- words from the catalog --------------------------- */

describe("wordSpansFromClips", () => {
  /** A clip timed as these words. */
  const clipOf = (...words: string[]): VoiceClip => ({
    file: "x.mp3",
    text: words.join(" "),
    durationMs: 1000,
    words: words.map((text, index) =>
      word(text, index * 100, index * 100 + 100),
    ),
  });

  it("finds each timed word in the text, in order", () => {
    expect(
      wordSpansFromClips("Welcome to the training.", [
        clipOf("Welcome", "to", "the", "training."),
      ]),
    ).toEqual([
      { text: "Welcome", start: 0, end: 7 },
      { text: "to", start: 8, end: 10 },
      { text: "the", start: 11, end: 14 },
      { text: "training.", start: 15, end: 24 },
    ]);
  });

  it("carries on from one clip to the next", () => {
    expect(
      wordSpansFromClips("One two. Three four.", [
        clipOf("One", "two."),
        clipOf("Three", "four."),
      ]),
    ).toEqual([
      { text: "One", start: 0, end: 3 },
      { text: "two.", start: 4, end: 8 },
      { text: "Three", start: 9, end: 14 },
      { text: "four.", start: 15, end: 20 },
    ]);
  });

  it("places a repeated word at each of its own positions", () => {
    const spans = wordSpansFromClips("to be or not to be", [
      clipOf("to", "be", "or", "not", "to", "be"),
    ]);
    expect(spans?.map((span) => span.start)).toEqual([0, 3, 6, 9, 13, 16]);
  });

  it("steps over spaces and punctuation that belong to no word", () => {
    expect(
      wordSpansFromClips("  「こんにちは」 世界。 …", [
        clipOf("こんにちは」", "世界。"),
      ]),
    ).toEqual([
      { text: "こんにちは」", start: 3, end: 9 },
      { text: "世界。", start: 10, end: 13 },
    ]);
  });

  it("accepts words cut differently from how this engine would cut them", () => {
    const spans = wordSpansFromClips("トレーニングへようこそ。", [
      clipOf("トレーニングへ", "ようこそ。"),
    ]);
    expect(spans?.map((span) => span.text)).toEqual([
      "トレーニングへ",
      "ようこそ。",
    ]);
  });

  it.each([
    [
      "a word is not in the text",
      "Welcome to the course.",
      ["Welcome", "to", "the", "training."],
    ],
    [
      "letters lie between two words",
      "Welcome all to the training.",
      ["Welcome", "to", "the", "training."],
    ],
    [
      "letters follow the last word",
      "Welcome to the training. Goodbye",
      ["Welcome", "to", "the", "training."],
    ],
    [
      "the words are out of order",
      "Welcome to the training.",
      ["to", "Welcome", "the", "training."],
    ],
    [
      "a word is empty",
      "Welcome to the training.",
      ["Welcome", "", "to", "the", "training."],
    ],
  ])("gives nothing when %s", (_name, text, words) => {
    expect(wordSpansFromClips(text, [clipOf(...words)])).toBeNull();
  });

  it("gives nothing when a clip has no word timing, or there are no clips", () => {
    const untimed: VoiceClip = {
      file: "x.mp3",
      text: "Thank you.",
      durationMs: 1000,
    };
    expect(
      wordSpansFromClips("Welcome. Thank you.", [clipOf("Welcome."), untimed]),
    ).toBeNull();
    expect(wordSpansFromClips("Welcome.", [])).toBeNull();
  });
});

describe("timedWordSpans", () => {
  const TEXT = "Welcome to the training. Click next.";

  it("places the words of a message that has audio", () => {
    const spans = timedWordSpans(MANIFEST, "h1", null, TEXT);
    expect(spans?.map((span) => span.text)).toEqual([
      "Welcome",
      "to",
      "the",
      "training.",
      "Click",
      "next.",
    ]);
  });

  it("gives nothing without a catalog, or for a message it does not have", () => {
    expect(timedWordSpans(null, "h1", null, TEXT)).toBeNull();
    expect(timedWordSpans(undefined, "h1", null, TEXT)).toBeNull();
    expect(timedWordSpans(MANIFEST, "unknown", null, TEXT)).toBeNull();
  });

  it("gives nothing for a message timed by the sentence only", () => {
    expect(timedWordSpans(MANIFEST, "h2", null, "Thank you.")).toBeNull();
  });

  it("gives nothing when the text is not what the audio was made from", () => {
    expect(
      timedWordSpans(
        MANIFEST,
        "h1",
        null,
        "Welcome to the course. Click next.",
      ),
    ).toBeNull();
  });

  it("uses another voice's words when the preferred voice's do not fit", () => {
    // Only the male voice has been regenerated for the new wording.
    const mixed: VoiceManifest = {
      variants: ["female", "male"],
      keys: {},
      entries: {
        h1: {
          female: MANIFEST.entries.h1.female,
          male: {
            ...MANIFEST.entries.h1.male,
            clips: [
              {
                file: "m.mp3",
                text: "Welcome back.",
                durationMs: 1000,
                words: [word("Welcome", 0, 400), word("back.", 400, 900)],
              },
            ],
          },
        },
      },
    };
    expect(
      timedWordSpans(mixed, "h1", "female", "Welcome back.")?.map(
        (s) => s.text,
      ),
    ).toEqual(["Welcome", "back."]);
  });
});

/* --------------------------- useVoice and variants --------------------------- */

describe("useVoice and useVoiceVariants", () => {
  function mountHooks(variant?: string | null) {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <I18nProvider
        locales={["en-US"]}
        initialLocale="en-US"
        loadVoiceManifest={loadManifest}
      >
        {children}
      </I18nProvider>
    );
    return renderHook(
      () => ({
        voice: useVoice("intro", variant),
        variants: useVoiceVariants(),
        i18n: useI18n(),
      }),
      { wrapper },
    );
  }

  it("give nothing until the audio catalog has loaded", async () => {
    const { result } = mountHooks();
    expect(result.current.voice).toBeNull();
    expect(result.current.variants).toEqual([]);
    await waitFor(() => expect(result.current.voice).not.toBeNull());
    expect(result.current.variants).toEqual(["female", "male"]);
    expect(result.current.voice?.clips[0].url).toBe(FEMALE_0);
  });

  it("follow the voice the user prefers", async () => {
    const { result } = mountHooks();
    await waitFor(() => expect(result.current.voice).not.toBeNull());
    act(() => result.current.i18n.setVoiceVariant("male"));
    expect(result.current.voice?.variant).toBe("male");
  });

  it("let one call choose its own voice, or the default, over the preference", async () => {
    window.localStorage.setItem("glotforge:voice-variant", "female");
    const male = mountHooks("male");
    await waitFor(() => expect(male.result.current.voice).not.toBeNull());
    expect(male.result.current.voice?.variant).toBe("male");
    resetBrowser();

    window.localStorage.setItem("glotforge:voice-variant", "male");
    const first = mountHooks(null);
    await waitFor(() => expect(first.result.current.voice).not.toBeNull());
    expect(first.result.current.voice?.variant).toBe("female");
  });

  it("use the provider's audio address", async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <I18nProvider
        locales={["en-US"]}
        initialLocale="en-US"
        loadVoiceManifest={loadManifest}
        audioBaseUrl="https://cdn.example.com/audio"
      >
        {children}
      </I18nProvider>
    );
    const { result } = renderHook(() => useVoice("intro"), { wrapper });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.clips[0].url).toBe(
      "https://cdn.example.com/audio/en-US/h1-female-0.mp3",
    );
  });
});

/* ------------------------------ useVoicePlayer ------------------------------ */

describe("useVoicePlayer before it can play", () => {
  it("is unavailable and idle until the audio catalog has loaded", async () => {
    const pending = deferred<VoiceManifest>();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <I18nProvider
        locales={["en-US"]}
        initialLocale="en-US"
        loadVoiceManifest={() => pending.promise}
      >
        {children}
      </I18nProvider>
    );
    const { result } = renderHook(() => useVoicePlayer("intro"), { wrapper });
    const audio = FakeAudio.instances[0];

    expect(result.current.available).toBe(false);
    expect(result.current.status).toBe("idle");
    expect(result.current.durationMs).toBe(0);
    act(() => result.current.play());
    expect(audio.src).toBe("");
    expect(result.current.status).toBe("idle");

    await act(async () => {
      pending.resolve(MANIFEST);
    });
    expect(result.current.available).toBe(true);
    expect(result.current.durationMs).toBe(3500);
  });

  it("is unavailable for a message with no audio", async () => {
    const { player, audio } = await mountPlayer({ voiceKey: "unknown" });
    expect(player().available).toBe(false);
    act(() => player().play());
    expect(audio.src).toBe("");
    expect(player().status).toBe("idle");
  });

  it("is unavailable without a message", async () => {
    const { player } = await mountPlayer({ voiceKey: null });
    expect(player().available).toBe(false);
    expect(player().voice).toBeNull();
  });
});

describe("useVoicePlayer playing", () => {
  it("starts idle, with the message resolved", async () => {
    const { player, audio } = await mountPlayer();
    expect(player().available).toBe(true);
    expect(player().status).toBe("idle");
    expect(player().clip).toBeNull();
    expect(player().word).toBeNull();
    expect(player().currentMs).toBe(0);
    expect(player().durationMs).toBe(3500);
    expect(player().voice?.variant).toBe("female");
    expect(audio.src).toBe("");
    expect(audio.crossOrigin).toBeNull();
  });

  it("loads the first clip and plays it", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().play());
    expect(audio.src).toBe(FEMALE_0);
    expect(audio.paused).toBe(false);
    expect(player().status).toBe("playing");
    expect(player().clip).toBe(0);
    expect(player().word).toBeNull();
  });

  it("reports the word being spoken as playback moves", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().play());

    tick();
    expect(player().word).toBe(0);

    audio.currentTime = 0.5;
    tick();
    expect(player().word).toBe(1);
    expect(player().currentMs).toBe(500);

    audio.currentTime = 0.85;
    tick();
    expect(player().word).toBeNull();

    audio.currentTime = 1;
    tick();
    expect(player().word).toBe(3);
    expect(player().currentMs).toBe(1000);
  });

  it("goes on to the next clip, counting words across the message", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().play());
    act(() => audio.finish());

    expect(audio.src).toBe(FEMALE_1);
    expect(audio.paused).toBe(false);
    expect(player().status).toBe("playing");
    expect(player().clip).toBe(1);
    expect(player().currentMs).toBe(2000);

    audio.currentTime = 0.75;
    tick();
    expect(player().word).toBe(5);
    expect(player().currentMs).toBe(2750);
  });

  it("ends after the last clip and tells the app", async () => {
    const onEnd = vi.fn();
    const { player, audio } = await mountPlayer({
      voiceKey: "intro",
      options: { onEnd },
    });
    act(() => player().play());
    act(() => audio.finish());
    expect(onEnd).not.toHaveBeenCalled();
    act(() => audio.finish());

    expect(player().status).toBe("ended");
    expect(player().word).toBeNull();
    expect(player().currentMs).toBe(3500);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
  });

  it("starts over when played again after ending", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().play());
    act(() => audio.finish());
    act(() => audio.finish());
    act(() => player().play());
    expect(audio.src).toBe(FEMALE_0);
    expect(player().status).toBe("playing");
    expect(player().clip).toBe(0);
  });

  it("plays a message without word timing, reporting the clip only", async () => {
    const { player, audio } = await mountPlayer({ voiceKey: "solo" });
    act(() => player().play());
    audio.currentTime = 0.5;
    tick();
    expect(player().status).toBe("playing");
    expect(player().clip).toBe(0);
    expect(player().word).toBeNull();
    expect(player().currentMs).toBe(500);
    act(() => audio.finish());
    expect(player().status).toBe("ended");
  });
});

describe("useVoicePlayer controls", () => {
  it("pauses, and resumes from the same place without reloading", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().play());
    audio.currentTime = 0.5;
    tick();
    const loads = audio.loads;

    act(() => player().pause());
    expect(audio.paused).toBe(true);
    expect(player().status).toBe("paused");
    expect(player().word).toBe(1);
    expect(frames.size).toBe(0);

    act(() => player().play());
    expect(audio.paused).toBe(false);
    expect(audio.currentTime).toBe(0.5);
    expect(audio.loads).toBe(loads);
    expect(player().status).toBe("playing");
  });

  it("stops and rewinds to the start", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().play());
    audio.currentTime = 0.5;
    tick();

    act(() => player().stop());
    expect(audio.paused).toBe(true);
    expect(audio.currentTime).toBe(0);
    expect(player().status).toBe("idle");
    expect(player().clip).toBeNull();
    expect(player().word).toBeNull();
    expect(player().currentMs).toBe(0);
    expect(frames.size).toBe(0);
  });

  it("toggles between playing and paused", async () => {
    const { player } = await mountPlayer();
    act(() => player().toggle());
    expect(player().status).toBe("playing");
    act(() => player().toggle());
    expect(player().status).toBe("paused");
    act(() => player().toggle());
    expect(player().status).toBe("playing");
  });

  it("jumps to a clip and waits there when it was not playing", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().seekToClip(1));
    expect(audio.src).toBe(FEMALE_1);
    expect(audio.paused).toBe(true);
    expect(player().status).toBe("paused");
    expect(player().clip).toBe(1);
    expect(player().currentMs).toBe(2000);

    act(() => player().play());
    expect(audio.src).toBe(FEMALE_1);
    expect(player().status).toBe("playing");
  });

  it("jumps to a clip and keeps playing when it was", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().play());
    act(() => player().seekToClip(1));
    expect(audio.src).toBe(FEMALE_1);
    expect(audio.paused).toBe(false);
    expect(player().status).toBe("playing");
    expect(player().clip).toBe(1);
  });

  it("ignores a clip that does not exist", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().seekToClip(5));
    act(() => player().seekToClip(-1));
    expect(audio.src).toBe("");
    expect(player().status).toBe("idle");
  });

  it("jumps to a word once its clip has loaded", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().seekToWord(5));
    // The clip is on its way; nothing can be seeked yet.
    expect(audio.src).toBe(FEMALE_1);
    expect(audio.currentTime).toBe(0);

    act(() => audio.loaded());
    expect(audio.currentTime).toBe(0.5);
    expect(audio.paused).toBe(true);
    expect(player().status).toBe("paused");
    expect(player().clip).toBe(1);
    expect(player().word).toBe(5);
    expect(player().currentMs).toBe(2500);
  });

  it("jumps to a word in the clip being played and keeps playing", async () => {
    const { player, audio } = await mountPlayer();
    act(() => player().play());
    act(() => audio.loaded());
    const loads = audio.loads;

    act(() => player().seekToWord(2));
    expect(audio.loads).toBe(loads);
    expect(audio.currentTime).toBeCloseTo(0.6, 10);
    expect(audio.paused).toBe(false);
    expect(player().status).toBe("playing");
  });

  it("ignores a word that does not exist, or a message without word timing", async () => {
    const timed = await mountPlayer();
    act(() => timed.player().seekToWord(99));
    expect(timed.audio.src).toBe("");
    resetBrowser();

    const untimed = await mountPlayer({ voiceKey: "solo" });
    act(() => untimed.player().seekToWord(0));
    expect(untimed.audio.src).toBe("");
    expect(untimed.player().status).toBe("idle");
  });

  it("reports paused when the browser blocks playback", async () => {
    const { player, audio } = await mountPlayer();
    audio.playBlocked = true;
    await act(async () => {
      player().play();
    });
    expect(player().status).toBe("paused");
    expect(frames.size).toBe(0);
  });
});

describe("useVoicePlayer speed and loudness", () => {
  it("plays at the rate it is given, and follows a change", async () => {
    const { player, audio, rerender } = await mountPlayer({
      voiceKey: "intro",
      options: { rate: 1.5 },
    });
    act(() => player().play());
    expect(audio.playbackRate).toBe(1.5);
    rerender({ voiceKey: "intro", options: { rate: 0.75 } });
    expect(audio.playbackRate).toBe(0.75);
  });

  it("sets a volume up to 1 on the element itself", async () => {
    const { player, audio, rerender } = await mountPlayer({
      voiceKey: "intro",
      options: { volume: 0.4 },
    });
    act(() => player().play());
    expect(audio.volume).toBe(0.4);
    rerender({ voiceKey: "intro", options: { volume: 0 } });
    expect(audio.volume).toBe(0);
    rerender({ voiceKey: "intro", options: { volume: -3 } });
    expect(audio.volume).toBe(0);
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it("amplifies a volume above 1 through Web Audio for clips from the page's own origin", async () => {
    const { player, audio, rerender, unmount } = await mountPlayer({
      voiceKey: "intro",
      options: { volume: 1.6 },
    });
    act(() => player().play());

    expect(FakeAudioContext.instances).toHaveLength(1);
    const context = FakeAudioContext.instances[0];
    expect(context.gain.gain.value).toBe(1.6);
    expect(audio.volume).toBe(1);
    // A context made before the first tap starts suspended.
    expect(context.resumed).toBeGreaterThan(0);

    // Once routed through the gain node, it carries lower values too.
    rerender({ voiceKey: "intro", options: { volume: 0.5 } });
    expect(context.gain.gain.value).toBe(0.5);
    expect(audio.volume).toBe(1);
    expect(FakeAudioContext.instances).toHaveLength(1);

    unmount();
    expect(context.closed).toBe(1);
  });

  it("holds the volume at 1 for clips from another origin", async () => {
    const { player, audio } = await mountPlayer(
      { voiceKey: "intro", options: { volume: 1.6 } },
      { audioBaseUrl: "https://cdn.example.com/audio" },
    );
    act(() => player().play());
    expect(audio.src).toBe(
      "https://cdn.example.com/audio/en-US/h1-female-0.mp3",
    );
    expect(audio.crossOrigin).toBeNull();
    expect(audio.volume).toBe(1);
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it("amplifies clips from another origin when they are requested with CORS", async () => {
    const { player, audio } = await mountPlayer(
      { voiceKey: "intro", options: { volume: 1.6 } },
      {
        audioBaseUrl: "https://cdn.example.com/audio",
        audioCrossOrigin: "anonymous",
      },
    );
    expect(audio.crossOrigin).toBe("anonymous");
    act(() => player().play());
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0].gain.gain.value).toBe(1.6);
  });
});

describe("useVoicePlayer and what it follows", () => {
  it("plays the voice the user prefers, and resets when that changes", async () => {
    const { player, audio, result } = await mountPlayer();
    act(() => player().play());
    expect(audio.src).toBe(FEMALE_0);

    act(() => result.current.i18n.setVoiceVariant("male"));
    expect(player().status).toBe("idle");
    expect(player().clip).toBeNull();
    expect(audio.paused).toBe(true);
    expect(audio.src).toBe("");
    expect(player().voice?.variant).toBe("male");
    expect(player().durationMs).toBe(3900);

    act(() => player().play());
    expect(audio.src).toBe(MALE_0);
  });

  it("lets one player choose its own voice", async () => {
    const { player, audio } = await mountPlayer({
      voiceKey: "intro",
      options: { variant: "male" },
    });
    act(() => player().play());
    expect(audio.src).toBe(MALE_0);
  });

  it("resets and loads the new language's audio when the locale changes", async () => {
    const { player, audio, result } = await mountPlayer();
    act(() => player().play());

    act(() => result.current.i18n.setLocale("es-ES"));
    expect(player().status).toBe("idle");
    expect(audio.paused).toBe(true);
    expect(audio.src).toBe("");

    await waitFor(() => expect(player().available).toBe(true));
    act(() => player().play());
    expect(audio.src).toBe("/audio/i18n/es-ES/h1-female-0.mp3");
  });

  it("resets when it is pointed at another message", async () => {
    const { player, audio, rerender } = await mountPlayer();
    act(() => player().play());
    rerender({ voiceKey: "solo" });
    expect(player().status).toBe("idle");
    expect(audio.src).toBe("");
    expect(player().durationMs).toBe(1000);
  });

  it("stops and lets go of the audio element when it unmounts", async () => {
    const { player, audio, unmount } = await mountPlayer();
    act(() => player().play());
    expect(frames.size).toBe(1);
    unmount();
    expect(audio.paused).toBe(true);
    expect(audio.src).toBe("");
    expect(frames.size).toBe(0);
  });
});
