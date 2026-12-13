import { describe, expect, it } from "vitest";
import { PcmStream, pcmRate, startLead } from "./pcm-stream";

function streamOf(parts: number[][]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(Uint8Array.from(part));
      controller.close();
    },
  });
  return new Response(body);
}

const finished = (stream: PcmStream) =>
  new Promise<void>((resolve) => {
    if (stream.done) resolve();
    stream.subscribe(() => stream.done && resolve());
  });

describe("PcmStream", () => {
  it("joins samples split across chunks", async () => {
    // 0x4000 = 16384 → 0.5; 0xC000 = -16384 → -0.5; the second sample is split after its first byte.
    const stream = new PcmStream(streamOf([[0x00, 0x40, 0x00], [0xc0]]), 44_100);
    await finished(stream);
    expect(stream.chunks.flatMap((chunk) => [...chunk])).toEqual([0.5, -0.5]);
    expect(stream.failed).toBe(false);
  });

  it("measures buffered seconds", async () => {
    const stream = new PcmStream(streamOf([new Array(8).fill(0)]), 4);
    await finished(stream);
    expect(stream.secondsFrom(0)).toBe(1);
  });
});

describe("pcmRate", () => {
  it("reads the rate of raw PCM only", () => {
    expect(pcmRate("audio/pcm;rate=44100;encoding=signed-int;bits=16")).toBe(44_100);
    expect(pcmRate("audio/wav")).toBeNull();
    expect(pcmRate(null)).toBeNull();
  });
});

describe("startLead", () => {
  it("grows with the text and stays within bounds", () => {
    expect(startLead("Да.")).toBe(1.5);
    expect(startLead("а".repeat(300))).toBeCloseTo((300 / 13) * 0.16);
    expect(startLead("а".repeat(5000))).toBe(6);
  });
});
