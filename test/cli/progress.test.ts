import { afterEach, describe, expect, it, vi } from "vitest";
import { ProgressBar } from "../../src/cli/progress";

/**
 * The progress line of translate and voice: one line redrawn in place on
 * a terminal, and a plain line every so often when output is piped.
 */

const FILLED = String.fromCodePoint(0x2588);
const EMPTY = String.fromCodePoint(0x2591);

const terminal = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");

function setTerminal(isTTY: boolean): void {
  Object.defineProperty(process.stdout, "isTTY", {
    value: isTTY,
    configurable: true,
  });
}

afterEach(() => {
  if (terminal) Object.defineProperty(process.stdout, "isTTY", terminal);
  else delete (process.stdout as { isTTY?: boolean }).isTTY;
  vi.restoreAllMocks();
});

describe("ProgressBar on a terminal", () => {
  function written(run: (bar: ProgressBar) => void, total: number): string[] {
    setTerminal(true);
    const write = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    run(new ProgressBar(total));
    return write.mock.calls.map((call) => String(call[0]));
  }

  it("redraws one line with a bar, the count and the detail", () => {
    const out = written((bar) => bar.update(1, "es-ES  first"), 4);
    expect(out).toEqual([
      `\r${FILLED.repeat(6)}${EMPTY.repeat(18)} 1/4  es-ES  first`,
    ]);
  });

  it("fills the bar as work completes", () => {
    const out = written((bar) => {
      bar.update(2, "a");
      bar.update(4, "b");
    }, 4);
    expect(out[0]).toBe(`\r${FILLED.repeat(12)}${EMPTY.repeat(12)} 2/4  a`);
    expect(out[1]).toBe(`\r${FILLED.repeat(24)} 4/4  b`);
  });

  it("pads a shorter line so nothing of the longer one is left behind", () => {
    const out = written((bar) => {
      bar.update(1, "a long detail here");
      bar.update(2, "short");
    }, 4);
    expect(out[1].length).toBe(out[0].length);
    expect(out[1].trimEnd().endsWith("short")).toBe(true);
  });

  it("ends the line when finished, if it drew one", () => {
    const drew = written((bar) => {
      bar.update(1, "a");
      bar.finish();
    }, 4);
    expect(drew[drew.length - 1]).toBe("\n");

    vi.restoreAllMocks();
    const nothing = written((bar) => bar.finish(), 4);
    expect(nothing).toEqual([]);
  });

  it("never draws past full, and draws nothing for no work", () => {
    const over = written((bar) => bar.update(9, "a"), 4);
    expect(over[0]).toBe(`\r${FILLED.repeat(24)} 9/4  a`);

    vi.restoreAllMocks();
    const none = written((bar) => bar.update(0, "a"), 0);
    expect(none).toEqual([]);
  });
});

describe("ProgressBar when output is piped", () => {
  function logged(run: (bar: ProgressBar) => void, total: number): string[] {
    setTerminal(false);
    const write = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    run(new ProgressBar(total));
    expect(write).not.toHaveBeenCalled();
    return log.mock.calls.map((call) => String(call[0]));
  }

  it("prints a plain line about every ten percent", () => {
    const out = logged((bar) => {
      for (let done = 1; done <= 100; done++) bar.update(done, `item ${done}`);
    }, 100);
    expect(out[0]).toBe("[1%] 1/100  item 1");
    expect(out[1]).toBe("[11%] 11/100  item 11");
    expect(out[out.length - 1]).toBe("[100%] 100/100  item 100");
    expect(out.length).toBeLessThanOrEqual(11);
  });

  it("always prints the last item", () => {
    const out = logged((bar) => {
      bar.update(1, "a");
      bar.update(2, "b");
      bar.update(3, "c");
    }, 3);
    expect(out[out.length - 1]).toBe("[100%] 3/3  c");
  });

  it("prints nothing extra when finished", () => {
    const out = logged((bar) => {
      bar.update(1, "a");
      bar.finish();
    }, 1);
    expect(out).toEqual(["[100%] 1/1  a"]);
  });
});
