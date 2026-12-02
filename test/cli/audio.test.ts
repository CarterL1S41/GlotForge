import { describe, expect, it } from "vitest";
import {
  audioDurationMs,
  mp3FromPcm,
  readPcm,
  wavFromPcm,
  type PcmAudio,
} from "../../src/cli/audio";

/**
 * Clip durations go into the audio catalog and decide where each clip
 * sits on a message's timeline, so they are read from the bytes with no
 * decoder. The encoder turns the uncompressed audio a speech model
 * returns into the MP3 clips that are stored.
 */

/** A sine tone, interleaved by channel. */
function tone(seconds: number, sampleRate: number, channels = 1): PcmAudio {
  const frames = Math.round(seconds * sampleRate);
  const samples = new Int16Array(frames * channels);
  for (let i = 0; i < frames; i++) {
    const value = Math.round(
      Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000,
    );
    for (let c = 0; c < channels; c++) samples[i * channels + c] = value;
  }
  return { sampleRate, channels, samples };
}

/** An MP3 made of `count` empty frames with the given four header bytes. */
function mp3Frames(
  header: number[],
  frameLength: number,
  count: number,
): Buffer {
  const frame = Buffer.alloc(frameLength);
  Buffer.from(header).copy(frame, 0);
  return Buffer.concat(Array.from({ length: count }, () => frame));
}

// MPEG-1 Layer III, 128 kbps, 44.1 kHz: 1152 samples in 417 bytes.
const MPEG1_HEADER = [0xff, 0xfb, 0x90, 0x00];
const MPEG1_FRAME_BYTES = 417;
// MPEG-2 Layer III, 64 kbps, 24 kHz: 576 samples in 192 bytes.
const MPEG2_HEADER = [0xff, 0xf3, 0x84, 0x00];
const MPEG2_FRAME_BYTES = 192;

describe("WAV", () => {
  it("writes a header that describes the samples", () => {
    const wav = wavFromPcm(tone(1, 24000));
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.length).toBe(44 + 24000 * 2);
  });

  it("reads back the duration", () => {
    expect(audioDurationMs(wavFromPcm(tone(1, 24000)), "LINEAR16")).toBe(1000);
    expect(audioDurationMs(wavFromPcm(tone(0.5, 24000)), "LINEAR16")).toBe(500);
    expect(audioDurationMs(wavFromPcm(tone(1, 44100, 2)), "LINEAR16")).toBe(
      1000,
    );
  });

  it("reads back the samples it wrote", () => {
    const original = tone(0.25, 24000);
    const read = readPcm(wavFromPcm(original));
    expect(read.sampleRate).toBe(24000);
    expect(read.channels).toBe(1);
    expect(Array.from(read.samples)).toEqual(Array.from(original.samples));
  });

  it("keeps both channels of stereo audio", () => {
    const original = tone(0.1, 44100, 2);
    const read = readPcm(wavFromPcm(original));
    expect(read.sampleRate).toBe(44100);
    expect(read.channels).toBe(2);
    expect(read.samples.length).toBe(original.samples.length);
  });

  it("measures what is there when the header gives a streaming size", () => {
    for (const size of [0, 0xffffffff]) {
      const wav = wavFromPcm(tone(1, 24000));
      wav.writeUInt32LE(size, 40);
      expect(audioDurationMs(wav, "LINEAR16")).toBe(1000);
      expect(readPcm(wav).samples.length).toBe(24000);
    }
  });

  it("refuses bytes that are not a WAV file", () => {
    expect(() => audioDurationMs(Buffer.from("nope"), "LINEAR16")).toThrow(
      "not a WAV file",
    );
    expect(() => audioDurationMs(Buffer.alloc(64), "LINEAR16")).toThrow(
      "not a WAV file",
    );
  });

  it("refuses a WAV file with no audio in it", () => {
    const headerOnly = wavFromPcm(tone(1, 24000)).subarray(0, 36);
    expect(() => audioDurationMs(headerOnly, "LINEAR16")).toThrow(
      "WAV file has no data chunk",
    );
    expect(() => readPcm(headerOnly)).toThrow("WAV file has no data chunk");
  });

  it("refuses audio that is not 16-bit", () => {
    const wav = wavFromPcm(tone(1, 24000));
    wav.writeUInt16LE(8, 34);
    expect(() => readPcm(wav)).toThrow(/unsupported WAV audio .*8-bit/);
  });
});

describe("raw PCM from a speech model", () => {
  const bytes = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);

  it("takes the sample rate from the MIME type", () => {
    const pcm = readPcm(bytes, "audio/L16;rate=16000");
    expect(pcm.sampleRate).toBe(16000);
    expect(pcm.channels).toBe(1);
    expect(Array.from(pcm.samples)).toEqual([1, 2, 3, 4]);
    expect(readPcm(bytes, "audio/L16;codec=pcm;rate=24000").sampleRate).toBe(
      24000,
    );
  });

  it("takes the channel count when the MIME type gives one", () => {
    expect(readPcm(bytes, "audio/L16;rate=48000;channels=2").channels).toBe(2);
  });

  it("assumes 24 kHz mono when the MIME type says neither", () => {
    const pcm = readPcm(bytes, "audio/pcm");
    expect(pcm.sampleRate).toBe(24000);
    expect(pcm.channels).toBe(1);
  });

  it("drops a trailing odd byte", () => {
    expect(
      readPcm(Buffer.from([1, 0, 2, 0, 9]), "audio/L16;rate=24000").samples
        .length,
    ).toBe(2);
  });

  it("refuses audio it does not know how to read", () => {
    expect(() => readPcm(bytes, "audio/ogg")).toThrow(
      "unexpected audio from the speech model (audio/ogg)",
    );
    expect(() => readPcm(bytes)).toThrow(
      "unexpected audio from the speech model (no MIME type)",
    );
  });
});

describe("MP3 duration", () => {
  it("counts the frames of an MPEG-1 file", () => {
    const mp3 = mp3Frames(MPEG1_HEADER, MPEG1_FRAME_BYTES, 100);
    expect(audioDurationMs(mp3, "MP3")).toBe(
      Math.round(((100 * 1152) / 44100) * 1000),
    );
  });

  it("counts the frames of an MPEG-2 file, the kind a 24 kHz voice produces", () => {
    const mp3 = mp3Frames(MPEG2_HEADER, MPEG2_FRAME_BYTES, 125);
    expect(audioDurationMs(mp3, "MP3")).toBe(3000);
  });

  it("skips an ID3 tag, even one that contains what looks like a frame", () => {
    const body = Buffer.alloc(20);
    Buffer.from(MPEG2_HEADER).copy(body, 4);
    const tag = Buffer.concat([
      Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20]),
      body,
    ]);
    const mp3 = Buffer.concat([
      tag,
      mp3Frames(MPEG2_HEADER, MPEG2_FRAME_BYTES, 125),
    ]);
    expect(audioDurationMs(mp3, "MP3")).toBe(3000);
  });

  it("leaves an info frame out of the count", () => {
    const info = Buffer.alloc(MPEG2_FRAME_BYTES);
    Buffer.from(MPEG2_HEADER).copy(info, 0);
    info.write("Xing", 21, "ascii");
    const mp3 = Buffer.concat([
      info,
      mp3Frames(MPEG2_HEADER, MPEG2_FRAME_BYTES, 125),
    ]);
    expect(audioDurationMs(mp3, "MP3")).toBe(3000);
  });

  it("refuses bytes with no audio frames", () => {
    expect(() => audioDurationMs(Buffer.alloc(200), "MP3")).toThrow(
      "no MPEG audio frames found",
    );
  });
});

describe("MP3 encoding", () => {
  it("encodes one second of audio as about one second of MP3", async () => {
    const mp3 = await mp3FromPcm(tone(1, 24000), 64);
    const durationMs = audioDurationMs(mp3, "MP3");
    // The encoder pads the start and end by a few frames.
    expect(durationMs).toBeGreaterThanOrEqual(990);
    expect(durationMs).toBeLessThanOrEqual(1100);
  });

  it("encodes silence", async () => {
    const silence: PcmAudio = {
      sampleRate: 24000,
      channels: 1,
      samples: new Int16Array(12000),
    };
    const mp3 = await mp3FromPcm(silence, 64);
    const durationMs = audioDurationMs(mp3, "MP3");
    expect(durationMs).toBeGreaterThanOrEqual(490);
    expect(durationMs).toBeLessThanOrEqual(620);
  });

  it("encodes stereo", async () => {
    const mp3 = await mp3FromPcm(tone(1, 44100, 2), 128);
    const durationMs = audioDurationMs(mp3, "MP3");
    expect(durationMs).toBeGreaterThanOrEqual(990);
    expect(durationMs).toBeLessThanOrEqual(1100);
  });

  it("makes a smaller file at a lower bitrate", async () => {
    const low = await mp3FromPcm(tone(1, 24000), 32);
    const high = await mp3FromPcm(tone(1, 24000), 128);
    expect(low.length).toBeLessThan(high.length);
  });

  it("gives separate bytes for each clip", async () => {
    const first = await mp3FromPcm(tone(0.5, 24000), 64);
    const copy = Buffer.from(first);
    await mp3FromPcm(tone(1, 24000), 64);
    // Encoding a second clip must not change the first one's bytes.
    expect(first.equals(copy)).toBe(true);
  });

  it("refuses more than two channels", async () => {
    await expect(mp3FromPcm(tone(0.1, 24000, 3), 64)).rejects.toThrow(
      "cannot encode 3-channel audio as MP3",
    );
  });
});
