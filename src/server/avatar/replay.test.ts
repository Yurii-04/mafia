import { describe, expect, it } from "vitest";
import { Replay } from "./replay";

const bytes = (...values: number[]) => new Uint8Array(values);

async function readAll(stream: ReadableStream<Uint8Array>): Promise<number[]> {
  const out: number[] = [];
  for await (const chunk of stream) out.push(...chunk);
  return out;
}

describe("Replay", () => {
  it("gives a late reader everything from the start, then what still comes", async () => {
    const replay = new Replay();
    replay.push(bytes(1, 2));
    const early = readAll(replay.reader());
    replay.push(bytes(3));
    const late = readAll(replay.reader());
    replay.push(bytes(4));
    replay.finish();
    expect(await early).toEqual([1, 2, 3, 4]);
    expect(await late).toEqual([1, 2, 3, 4]);
    expect(await readAll(replay.reader())).toEqual([1, 2, 3, 4]);
  });

  it("passes an error on after the bytes before it", async () => {
    const replay = new Replay();
    const reader = replay.reader().getReader();
    replay.push(bytes(7));
    replay.finish(new Error("cut"));
    expect((await reader.read()).value).toEqual(bytes(7));
    await expect(reader.read()).rejects.toThrow("cut");
  });
});
