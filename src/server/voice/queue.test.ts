import { describe, expect, it } from "vitest";
import { GATHER_MS, releasedWhenDone, voiceTurn } from "./queue";

const tick = () => new Promise((r) => setTimeout(r, 0));
const gathered = () => new Promise((r) => setTimeout(r, GATHER_MS + 20));

describe("voiceTurn", () => {
  it("runs one at a time per game and lets the earliest waiting seq go next", async () => {
    const order: number[] = [];
    const take = (seq: number) =>
      voiceTurn("g1", seq).then((release) => {
        order.push(seq);
        return release;
      });
    const later = take(40);
    const a = take(30); // asked a moment after 40, played before it
    await gathered();
    expect(order).toEqual([30]);
    const sooner = take(32); // asked after 40, needed before it

    (await a)();
    await tick();
    expect(order).toEqual([30, 32]);

    (await sooner)();
    await tick();
    expect(order).toEqual([30, 32, 40]);
    (await later)();
  });

  it("does not make games wait for one another", async () => {
    const r1 = await voiceTurn("g2", 1);
    const other = await voiceTurn("g3", 1); // resolves although g2 is busy
    for (const r of [r1, other]) r();
  });

  it("releases once however often release is called", async () => {
    const r1 = await voiceTurn("g4", 1);
    let second = false;
    const p2 = voiceTurn("g4", 2).then((r) => {
      second = true;
      return r;
    });
    let third = false;
    const p3 = voiceTurn("g4", 3).then((r) => {
      third = true;
      return r;
    });
    await gathered();
    r1();
    r1();
    await tick();
    expect([second, third]).toEqual([true, false]);
    (await p2)();
    (await p3)();
  });

  it("drops a waiter whose request was aborted", async () => {
    const r1 = await voiceTurn("g5", 1);
    const controller = new AbortController();
    const aborted = voiceTurn("g5", 2, controller.signal);
    let third = false;
    const p3 = voiceTurn("g5", 3).then((r) => {
      third = true;
      return r;
    });
    await gathered();
    controller.abort();
    await expect(aborted).rejects.toBeDefined();
    r1();
    await tick();
    expect(third).toBe(true);
    (await p3)();
  });
});

describe("releasedWhenDone", () => {
  it("releases a whole body at once", () => {
    let released = 0;
    releasedWhenDone(new Uint8Array([1]), () => released++);
    expect(released).toBe(1);
  });

  it("releases a stream when it has been read to the end, not before", async () => {
    let released = 0;
    const source = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array([1, 2]));
        c.enqueue(new Uint8Array([3]));
        c.close();
      },
    });
    const body = releasedWhenDone(source, () => released++) as ReadableStream<Uint8Array>;
    const reader = body.getReader();
    await reader.read();
    expect(released).toBe(0);
    await reader.read();
    expect((await reader.read()).done).toBe(true);
    expect(released).toBe(1);
  });

  it("releases a stream the client cancels", async () => {
    let released = 0;
    const source = new ReadableStream<Uint8Array>({ pull() {} });
    const body = releasedWhenDone(source, () => released++) as ReadableStream<Uint8Array>;
    await body.cancel();
    expect(released).toBe(1);
  });
});
