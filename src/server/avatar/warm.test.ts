import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MINUTE = 60_000;

describe("warmAvatar", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let warmAvatar: typeof import("./index").warmAvatar;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubEnv("AVATAR_URL", "https://faces.example");
    vi.stubEnv("AVATAR_TOKEN", "t");
    fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    vi.resetModules(); // fresh throttle and activity state
    ({ warmAvatar } = await import("./index"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("warms at most once a minute", () => {
    warmAvatar();
    warmAvatar({ gameId: "g", lastSeq: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MINUTE + 1);
    warmAvatar({ gameId: "g", lastSeq: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops warming for a game that has not moved for ten minutes, and resumes when it moves", () => {
    warmAvatar({ gameId: "g", lastSeq: 5 });
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(MINUTE + 1);
      warmAvatar({ gameId: "g", lastSeq: 5 });
    }
    const whileFresh = fetchMock.mock.calls.length;
    vi.advanceTimersByTime(MINUTE + 1);
    warmAvatar({ gameId: "g", lastSeq: 5 });
    expect(fetchMock).toHaveBeenCalledTimes(whileFresh);

    warmAvatar({ gameId: "g", lastSeq: 6 });
    expect(fetchMock).toHaveBeenCalledTimes(whileFresh + 1);
  });

  it("does nothing without a configured service", () => {
    vi.stubEnv("AVATAR_URL", "");
    warmAvatar({ gameId: "g", lastSeq: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
