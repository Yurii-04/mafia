import { describe, expect, it } from "vitest";
import { decodeWav, pcmBytes, resample } from "./wav";

function wav(samples: number[], { sampleRate = 44_100, channels = 1, float = false } = {}): Uint8Array {
  const bytesPerSample = float ? 4 : 2;
  const dataSize = samples.length * bytesPerSample;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);
  const writeTag = (offset: number, tag: string) => {
    for (let i = 0; i < 4; i++) view.setUint8(offset + i, tag.charCodeAt(i));
  };
  writeTag(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeTag(8, "WAVE");
  writeTag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, float ? 3 : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, bytesPerSample * 8, true);
  writeTag(36, "data");
  view.setUint32(40, dataSize, true);
  samples.forEach((sample, i) => {
    if (float) view.setFloat32(44 + i * 4, sample, true);
    else view.setInt16(44 + i * 2, sample, true);
  });
  return bytes;
}

describe("decodeWav", () => {
  it("reads 16-bit mono", () => {
    const audio = decodeWav(wav([0, 1000, -1000, 32767]));
    expect(audio.sampleRate).toBe(44_100);
    expect([...audio.samples]).toEqual([0, 1000, -1000, 32767]);
  });

  it("downmixes stereo", () => {
    const audio = decodeWav(wav([100, 300, -200, 0], { channels: 2 }));
    expect([...audio.samples]).toEqual([200, -100]);
  });

  it("reads 32-bit float", () => {
    const audio = decodeWav(wav([0, 0.5, -1], { float: true }));
    expect([...audio.samples]).toEqual([0, 16384, -32767]);
  });

  it("tolerates a streamed data size larger than the file", () => {
    const bytes = wav([1, 2, 3]);
    new DataView(bytes.buffer).setUint32(40, 0xffffffff, true);
    expect([...decodeWav(bytes).samples]).toEqual([1, 2, 3]);
  });

  it("rejects other files", () => {
    expect(() => decodeWav(new TextEncoder().encode("ID3 not a wav"))).toThrow("Not a WAV file");
  });
});

describe("resample", () => {
  it("averages windows when downsampling", () => {
    expect([...resample(Int16Array.from([0, 2, 4, 6, 8, 10]), 48_000, 16_000)]).toEqual([2, 8]);
  });

  it("produces the expected length from 44.1 kHz", () => {
    expect(resample(new Int16Array(44_100), 44_100, 16_000)).toHaveLength(16_000);
  });

  it("interpolates when upsampling", () => {
    expect([...resample(Int16Array.from([0, 100]), 8_000, 16_000)]).toEqual([0, 50, 100, 100]);
  });
});

describe("pcmBytes", () => {
  it("writes little-endian int16", () => {
    expect([...pcmBytes(Int16Array.from([1, -2]))]).toEqual([1, 0, 0xfe, 0xff]);
  });
});
